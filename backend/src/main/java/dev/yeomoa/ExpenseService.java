package dev.yeomoa;

import java.math.BigDecimal;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
final class ExpenseService {
    private static final List<String> CURRENCIES = List.of("KRW","JPY","USD","EUR","VND","THB","TWD",
        "GBP","CNY","HKD","SGD","AUD","CAD","CHF","NZD","MYR","PHP","IDR","INR","MXN","AED");
    private static final List<String> CATEGORIES = List.of("food","stay","transport","activity","shopping","other");
    private static final int MAX_ROWS = 2000;
    private static final long MAX_TRANSFER = 999_999_999_999_999L;
    private final JdbcTemplate db;
    private final TripService trips;

    ExpenseService(JdbcTemplate db, TripService trips) {
        this.db = db;
        this.trips = trips;
    }

    private static DomainFailure invalid(String message) {
        return new DomainFailure(400, "INVALID_EXPENSE", message);
    }

    private static int scale(String currency) {
        return switch (currency) {
            case "KRW","JPY","VND" -> 0;
            default -> 2;
        };
    }

    private static String decimal(String currency, long minor) {
        return BigDecimal.valueOf(minor, scale(currency)).toPlainString();
    }

    private static long parse(String currency, Object raw, boolean transfer) {
        int digits = scale(currency);
        if (!(raw instanceof String s) || !s.matches("[0-9]{1,15}(\\.[0-9]{1,2})?"))
            throw invalid("금액은 숫자와 소수점만 사용해 주세요.");
        BigDecimal value = new BigDecimal(s);
        if (value.scale() > digits) throw invalid(digits == 0 ? "이 통화는 정수로 입력해 주세요." : "소수점 아래 두 자리까지 입력해 주세요.");
        long minor = value.movePointRight(digits).longValueExact();
        long max = transfer ? MAX_TRANSFER : 99_999_999_999_999L;
        if (minor < 1 || minor > max) throw invalid("0보다 크고 " + decimal(currency,max) + " " + currency + " 이하로 입력해 주세요.");
        return minor;
    }

    // All callers are in the authenticated request transaction. Lock even an empty ledger
    // so a concurrent first write cannot split a read across two versions.
    private long lock(String trip, boolean write) {
        db.queryForObject(write ? "SELECT pg_advisory_xact_lock(hashtextextended(?,9))"
            : "SELECT pg_advisory_xact_lock_shared(hashtextextended(?,9))", Object.class, trip);
        return db.queryForObject("SELECT coalesce((SELECT version FROM expense_versions WHERE trip_id=?),1)", Long.class, trip);
    }

    private static final class Balance {
        long paid, share, sent, received;
        long net() { return paid - share + sent - received; }
    }

    private static final class Ledger {
        final String currency;
        final Map<String,Balance> people = new TreeMap<>();
        long total;

        Ledger(String currency) { this.currency = currency; }
        Balance person(String id) { return people.computeIfAbsent(id, ignored -> new Balance()); }
        String money(long amount) { return decimal(currency, amount); }

        Map<String,Object> summary() {
            var balances = new ArrayList<Map<String,Object>>();
            var senders = new LinkedHashMap<String,Long>();
            var recipients = new LinkedHashMap<String,Long>();
            people.forEach((id,b) -> {
                balances.add(Map.of("userId",id, "paid",money(b.paid), "share",money(b.share),
                    "sent",money(b.sent), "received",money(b.received), "net",money(b.net())));
                if (b.net() < 0) senders.put(id, -b.net());
                if (b.net() > 0) recipients.put(id, b.net());
            });
            var suggestions = new ArrayList<Map<String,Object>>();
            while (!senders.isEmpty()) {
                var from = senders.firstEntry();
                var to = recipients.firstEntry();
                long amount = Math.min(MAX_TRANSFER, Math.min(from.getValue(), to.getValue()));
                suggestions.add(Map.of("senderId",from.getKey(),"recipientId",to.getKey(),"amount",money(amount)));
                senders.compute(from.getKey(), (k,v) -> v == amount ? null : v - amount);
                recipients.compute(to.getKey(), (k,v) -> v == amount ? null : v - amount);
            }
            return Map.of("currency",currency, "total",money(total), "balances",balances, "suggestions",suggestions);
        }
    }

    private record Snapshot(List<Map<String,Object>> expenses, List<Map<String,Object>> transfers, Map<String,Ledger> accounts) {}

    private Snapshot snapshot(String trip) {
        var accounts = new TreeMap<String,Ledger>();
        var shares = new HashMap<String,Map<String,String>>();
        var expenses = db.queryForList("""
            SELECT id, title, spent_on, category, payer_id, currency, amount_minor
            FROM expenses WHERE trip_id=? ORDER BY spent_on DESC, created_at DESC, id
            """,trip).stream().map(Sql::publicRow).toList();
        var byExpense = new HashMap<String,Ledger>();
        for (var e : expenses) {
            String id = (String)e.get("id");
            Ledger ledger = accounts.computeIfAbsent((String)e.get("currency"), Ledger::new);
            long amount = (long)e.remove("amountMinor");
            ledger.total += amount;
            ledger.person((String)e.get("payerId")).paid += amount;
            byExpense.put(id, ledger);
            e.put("amount",ledger.money(amount));
            e.put("shares",shares.computeIfAbsent(id, ignored -> new LinkedHashMap<>()));
        }
        for (var s : db.queryForList("SELECT expense_id,user_id,amount_minor FROM expense_shares WHERE trip_id=? ORDER BY user_id",trip)) {
            String id = (String)s.get("expense_id"), person = (String)s.get("user_id");
            Ledger ledger = byExpense.get(id);
            long amount = (long)s.get("amount_minor");
            ledger.person(person).share += amount;
            shares.get(id).put(person,ledger.money(amount));
        }
        var transfers = db.queryForList("""
            SELECT id, sender_id, recipient_id, recorded_by, currency, amount_minor,
                   to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
            FROM settlements WHERE trip_id=? ORDER BY created_at DESC, id
            """,trip).stream().map(Sql::publicRow).toList();
        for (var t : transfers) {
            Ledger ledger = accounts.computeIfAbsent((String)t.get("currency"), Ledger::new);
            long amount = (long)t.remove("amountMinor");
            ledger.person((String)t.get("senderId")).sent += amount;
            ledger.person((String)t.get("recipientId")).received += amount;
            t.put("amount",ledger.money(amount));
        }
        return new Snapshot(expenses,transfers,accounts);
    }

    Map<String,Object> read(String trip, String actor) {
        long version = lock(trip,false);
        Snapshot data = snapshot(trip);
        var currencies = new LinkedHashMap<String,Integer>();
        CURRENCIES.forEach(c -> currencies.put(c,scale(c)));
        return Map.of("trip",trips.get(trip,actor),"members",trips.members(trip,actor),"version",version,
            "currencies",currencies,"expenses",data.expenses(),"settlements",data.transfers(),
            "summary",data.accounts().values().stream().map(Ledger::summary).toList());
    }

    MutationService.Reply write(String trip, String actor, String collection, String method, String id, Object raw) {
        boolean transfer = collection.equals("settlements"), delete = method.equals("DELETE"), create = id == null;
        var input = Input.object(raw, delete ? List.of("version")
            : transfer ? List.of("version","senderId","recipientId","currency","amount")
            : List.of("version","title","spentOn","category","payerId","participantIds","currency","amount"));
        long version = Input.version(input.get("version"));
        if (lock(trip,true) != version) Input.changed(0);
        if (create) id = Sql.id();
        if (delete) {
            int count = db.update(transfer ? "DELETE FROM settlements WHERE trip_id=? AND id=?"
                : "DELETE FROM expenses WHERE trip_id=? AND id=?", trip,id);
            if (count == 0) throw DomainFailure.notFound();
        } else {
            if (create && db.queryForObject(transfer ? "SELECT count(*) FROM settlements WHERE trip_id=?"
                    : "SELECT count(*) FROM expenses WHERE trip_id=?",Integer.class,trip) >= MAX_ROWS)
                throw invalid("여행별 최대 기록 수에 도달했어요.");
            String currency = Input.choice(input.get("currency"), CURRENCIES,"CURRENCY","지원하는 통화를 선택해 주세요.");
            long amount = parse(currency, input.get("amount"), transfer);
            if (transfer) settle(trip, actor, id, currency, amount, input);
            else expense(trip, id, create, currency, amount, input);
        }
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
        var participants = new TreeSet<String>();
        for (Object item : selected) {
            if (!(item instanceof String user) || !participants.add(user)) throw invalid("동행자 선택을 확인해 주세요.");
        }
        var members = db.queryForList("SELECT user_id FROM memberships WHERE trip_id=? AND NOT departed",String.class,trip);
        if (!members.contains(payer) || !members.containsAll(participants)) throw invalid("현재 여행의 동행자만 선택할 수 있어요.");
        if (create) {
            db.update("INSERT INTO expenses(trip_id,id,title,spent_on,category,payer_id,currency,amount_minor) VALUES (?,?,?,?,?,?,?,?)",
                trip,id,title,date,category,payer,currency,amount);
        } else {
            if (db.update("UPDATE expenses SET title=?,spent_on=?,category=?,payer_id=?,currency=?,amount_minor=? WHERE trip_id=? AND id=?",
                    title,date,category,payer,currency,amount,trip,id) == 0) throw DomainFailure.notFound();
            db.update("DELETE FROM expense_shares WHERE trip_id=? AND expense_id=?",trip,id);
        }
        // Stable member order assigns each leftover minor unit exactly once.
        long each = amount / participants.size(), remainder = amount % participants.size();
        for (String user : participants) {
            db.update("INSERT INTO expense_shares(trip_id,expense_id,user_id,amount_minor) VALUES (?,?,?,?)",
                trip,id,user,each + (remainder > 0 ? 1 : 0));
            remainder--;
        }
    }

    private void settle(String trip, String actor, String id, String currency, long amount, Map<String,Object> input) {
        String from = Input.text(input.get("senderId"),"보낸 사람",100);
        String to = Input.text(input.get("recipientId"),"받은 사람",100);
        Ledger ledger = snapshot(trip).accounts().get(currency);
        if (ledger == null || from.equals(to) || ledger.person(from).net() > -amount || ledger.person(to).net() < amount)
            throw invalid("현재 보낼 금액과 받을 금액을 확인해 주세요.");
        db.update("INSERT INTO settlements(trip_id,id,sender_id,recipient_id,recorded_by,currency,amount_minor) VALUES (?,?,?,?,?,?,?)",
            trip,id,from,to,actor,currency,amount);
    }
}
