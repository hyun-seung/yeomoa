package dev.yeomoa;

import static dev.yeomoa.ExpenseAmounts.CURRENCIES;
import static dev.yeomoa.ExpenseAmounts.invalid;
import dev.yeomoa.expense.CurrencyLedger;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
final class ExpenseService {
    private static final List<String> CATEGORIES = List.of("food","stay","transport","activity","shopping","other");
    private static final int MAX_ROWS = 2000;
    private final JdbcTemplate db;
    private final TripService trips;

    ExpenseService(JdbcTemplate db, TripService trips) {
        this.db = db;
        this.trips = trips;
    }

    // All callers are in the authenticated request transaction. Lock even an empty ledger
    // so a concurrent first write cannot split a read across two versions.
    private long lock(String trip, boolean write) {
        db.queryForObject(write ? "SELECT pg_advisory_xact_lock(hashtextextended(?,9))"
            : "SELECT pg_advisory_xact_lock_shared(hashtextextended(?,9))", Object.class, trip);
        return db.queryForObject("SELECT coalesce((SELECT version FROM expense_versions WHERE trip_id=?),1)", Long.class, trip);
    }

    private static Map<String,Object> summary(CurrencyLedger ledger) {
        var balances = ledger.balances().stream().map(b -> Map.of(
            "userId", b.userId(), "paid", ledger.money(b.paid()), "share", ledger.money(b.share()),
            "sent", ledger.money(b.sent()), "received", ledger.money(b.received()), "net", ledger.money(b.net()))).toList();
        var suggestions = ledger.suggestions().stream().map(t -> Map.of(
            "senderId", t.senderId(), "recipientId", t.recipientId(), "amount", ledger.money(t.amount()))).toList();
        return Map.of("currency", ledger.currency(), "total", ledger.money(ledger.total()),
            "balances", balances, "suggestions", suggestions);
    }

    private record Snapshot(List<Map<String,Object>> expenses, List<Map<String,Object>> transfers, Map<String,CurrencyLedger> accounts) {}

    private Snapshot snapshot(String trip) {
        var accounts = new TreeMap<String,CurrencyLedger>();
        var shares = new HashMap<String,Map<String,String>>();
        var weights = new HashMap<String,Map<String,String>>();
        var expenses = db.queryForList("""
            SELECT id, title, spent_on, category, payer_id, currency, amount_minor, split_mode
            FROM expenses WHERE trip_id=? ORDER BY spent_on DESC, created_at DESC, id
            """,trip).stream().map(Sql::publicRow).toList();
        var byExpense = new HashMap<String,CurrencyLedger>();
        for (var e : expenses) {
            String id = (String)e.get("id");
            CurrencyLedger ledger = accounts.computeIfAbsent((String)e.get("currency"), CurrencyLedger::new);
            long amount = (long)e.remove("amountMinor");
            ledger.payment((String) e.get("payerId"), amount);
            byExpense.put(id, ledger);
            e.put("amount",ledger.money(amount));
            if ("weighted".equals(e.get("splitMode")))
                e.put("weights",weights.computeIfAbsent(id, ignored -> new LinkedHashMap<>()));
            e.put("shares",shares.computeIfAbsent(id, ignored -> new LinkedHashMap<>()));
        }
        for (var s : db.queryForList("SELECT expense_id,user_id,amount_minor,weight FROM expense_shares WHERE trip_id=? ORDER BY user_id",trip)) {
            String id = (String)s.get("expense_id"), person = (String)s.get("user_id");
            CurrencyLedger ledger = byExpense.get(id);
            long amount = (long)s.get("amount_minor");
            ledger.share(person, amount);
            shares.get(id).put(person,ledger.money(amount));
            if (s.get("weight") != null) weights.get(id).put(person,s.get("weight").toString());
        }
        var transfers = db.queryForList("""
            SELECT id, sender_id, recipient_id, recorded_by, currency, amount_minor,
                   to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
            FROM settlements WHERE trip_id=? ORDER BY created_at DESC, id
            """,trip).stream().map(Sql::publicRow).toList();
        for (var t : transfers) {
            CurrencyLedger ledger = accounts.computeIfAbsent((String)t.get("currency"), CurrencyLedger::new);
            long amount = (long)t.remove("amountMinor");
            ledger.transfer((String) t.get("senderId"), (String) t.get("recipientId"), amount);
            t.put("amount",ledger.money(amount));
        }
        return new Snapshot(expenses,transfers,accounts);
    }

    Map<String,Object> read(String trip, String actor) {
        long version = lock(trip,false);
        Snapshot data = snapshot(trip);
        var currencies = new LinkedHashMap<String,Integer>();
        CURRENCIES.forEach(c -> currencies.put(c, CurrencyLedger.scale(c)));
        var budgets = new TreeMap<String,String>();
        for (var row : db.queryForList("SELECT currency,amount_minor FROM trip_budgets WHERE trip_id=?",trip)) {
            String code = (String)row.get("currency");
            budgets.put(code,new CurrencyLedger(code).money((long)row.get("amount_minor")));
        }
        return Map.of("budgets",budgets,"trip",trips.get(trip,actor),"members",trips.members(trip,actor),"version",version,
            "currencies",currencies,"expenses",data.expenses(),"settlements",data.transfers(),
            "summary",data.accounts().values().stream().map(ExpenseService::summary).toList());
    }

    enum Operation {
        ADD, EDIT, REMOVE, SETTLE, REVERSE;

        List<String> fields() {
            return switch (this) {
                case ADD, EDIT -> List.of("version", "title", "spentOn", "category", "payerId", "participantIds",
                    "currency", "amount", "splitMode", "splitValues");
                case SETTLE -> List.of("version", "senderId", "recipientId", "currency", "amount");
                case REMOVE, REVERSE -> List.of("version");
            };
        }
    }

    MutationService.Reply write(String trip, String actor, Operation operation, String id, Object raw) {
        Map<String, Object> input = Input.object(raw, operation.fields());
        long version = Input.version(input.get("version"));
        if (lock(trip, true) != version) Input.changed(0);

        boolean create = operation == Operation.ADD || operation == Operation.SETTLE;
        if (create) id = Sql.id();
        switch (operation) {
            case REMOVE, REVERSE -> {
                String sql = operation == Operation.REVERSE
                    ? "DELETE FROM settlements WHERE trip_id=? AND id=?"
                    : "DELETE FROM expenses WHERE trip_id=? AND id=?";
                if (db.update(sql, trip, id) == 0) throw DomainFailure.notFound();
            }
            case ADD, EDIT, SETTLE -> {
                boolean transfer = operation == Operation.SETTLE;
                if (create) checkCapacity(trip, transfer);
                String currency = Input.choice(input.get("currency"), CURRENCIES, "CURRENCY", "지원하는 통화를 선택해 주세요.");
                long amount = ExpenseAmounts.parse(currency, input.get("amount"), transfer);
                if (transfer) settle(trip, actor, id, currency, amount, input);
                else expense(trip, id, create, currency, amount, input);
            }
        }
        return saved(trip, id, version, create);
    }

    private void checkCapacity(String trip, boolean transfer) {
        String sql = transfer ? "SELECT count(*) FROM settlements WHERE trip_id=?"
            : "SELECT count(*) FROM expenses WHERE trip_id=?";
        if (db.queryForObject(sql, Integer.class, trip) >= MAX_ROWS) {
            throw invalid("여행별 최대 기록 수에 도달했어요.");
        }
    }

    MutationService.Reply budget(String trip, String currency, boolean delete, Object raw) {
        if (!CURRENCIES.contains(currency)) throw invalid("지원하는 통화를 선택해 주세요.");
        var input = Input.object(raw, delete ? List.of("version") : List.of("version","amount"));
        long version = Input.version(input.get("version"));
        if (lock(trip,true) != version) Input.changed(0);
        if (delete) {
            if (db.update("DELETE FROM trip_budgets WHERE trip_id=? AND currency=?",trip,currency) == 0)
                throw DomainFailure.notFound();
        } else {
            long amount = ExpenseAmounts.parse(currency,input.get("amount"),false);
            db.update("""
                INSERT INTO trip_budgets(trip_id,currency,amount_minor) VALUES (?,?,?)
                ON CONFLICT (trip_id,currency) DO UPDATE SET amount_minor=excluded.amount_minor
                """,trip,currency,amount);
        }
        return saved(trip,currency,version,false);
    }

    private MutationService.Reply saved(String trip, String id, long version, boolean create) {
        db.update("""
            INSERT INTO expense_versions(trip_id,version) VALUES (?,?)
            ON CONFLICT (trip_id) DO UPDATE SET version=excluded.version
            """,trip,version+1);
        return MutationService.Reply.of(create ? 201 : 200, Map.of("id",id,"version",version+1),"expenses",trip);
    }

    private void expense(String trip, String id, boolean create, String currency, long amount, Map<String,Object> input) {
        String title = Input.text(input.get("title"),"지출 이름",80);
        String date = Input.date(input.get("spentOn"));
        if (date == null) throw invalid("지출 날짜를 선택해 주세요.");
        String category = Input.choice(input.get("category"),CATEGORIES,"CATEGORY","지출 분류를 선택해 주세요.");
        if (!create && Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS (
                SELECT 1 FROM memberships m WHERE m.trip_id=? AND m.departed AND m.user_id IN (
                    SELECT payer_id FROM expenses WHERE trip_id=? AND id=?
                    UNION ALL SELECT user_id FROM expense_shares WHERE trip_id=? AND expense_id=?
                )
            )
            """, Boolean.class,trip,trip,id,trip,id)))
            throw new DomainFailure(409,"HISTORICAL_EXPENSE","탈퇴한 동행이 포함된 지출은 수정할 수 없어요.");
        String payer = Input.text(input.get("payerId"),"결제자",100);
        if (!(input.get("participantIds") instanceof List<?> selected) || selected.isEmpty() || selected.size() > 100)
            throw invalid("비용을 나눌 동행자를 1~100명 선택해 주세요.");
        var participants = new HashSet<String>();
        for (Object item : selected) {
            if (!(item instanceof String user) || !participants.add(user)) throw invalid("동행자 선택을 확인해 주세요.");
        }
        var members = db.queryForList("SELECT user_id FROM memberships WHERE trip_id=? AND NOT departed",String.class,trip);
        if (!members.contains(payer) || !members.containsAll(participants)) throw invalid("현재 여행의 동행자만 선택할 수 있어요.");
        var split = ExpenseAmounts.allocate(currency,amount,participants,input);
        if (create) {
            db.update("""
                INSERT INTO expenses(trip_id,id,title,spent_on,category,payer_id,currency,amount_minor,split_mode)
                VALUES (?,?,?,?,?,?,?,?,?)
                """,trip,id,title,date,category,payer,currency,amount,split.mode());
        } else {
            // An older client cannot represent a custom split. Do not silently flatten it.
            if (!input.containsKey("splitMode") && Boolean.TRUE.equals(db.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM expenses WHERE trip_id=? AND id=? AND split_mode<>'equal')",
                    Boolean.class,trip,id))) throw invalid("차등 분담 지출은 새로고침한 뒤 수정해 주세요.");
            if (db.update("""
                    UPDATE expenses SET title=?,spent_on=?,category=?,payer_id=?,currency=?,amount_minor=?,split_mode=?
                    WHERE trip_id=? AND id=?
                    """,title,date,category,payer,currency,amount,split.mode(),trip,id) == 0)
                throw DomainFailure.notFound();
            db.update("DELETE FROM expense_shares WHERE trip_id=? AND expense_id=?",trip,id);
        }
        split.shares().forEach((user, share) -> db.update(
            "INSERT INTO expense_shares(trip_id,expense_id,user_id,amount_minor,weight) VALUES (?,?,?,?,?)",
            trip,id,user,share,split.weights().get(user)));
    }

    private void settle(String trip, String actor, String id, String currency, long amount, Map<String,Object> input) {
        String from = Input.text(input.get("senderId"),"보낸 사람",100);
        String to = Input.text(input.get("recipientId"),"받은 사람",100);
        CurrencyLedger ledger = snapshot(trip).accounts().get(currency);
        if (ledger == null || !ledger.canTransfer(from, to, amount))
            throw invalid("현재 보낼 금액과 받을 금액을 확인해 주세요.");
        db.update("INSERT INTO settlements(trip_id,id,sender_id,recipient_id,recorded_by,currency,amount_minor) VALUES (?,?,?,?,?,?,?)",
            trip,id,from,to,actor,currency,amount);
    }
}
