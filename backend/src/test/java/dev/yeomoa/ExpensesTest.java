package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class ExpensesTest extends ApiTestSupport {
    @Test void expenseRolesExactCurrenciesAndReplay() throws Exception {
        Client owner=actor(null,null);
        String tr=trip(owner), path="/api/trips/"+tr+"/expenses", key=Sql.id();
        Client viewer=actor("viewer",tr), editor=actor("editor",tr), outsider=actor(null,null);
        var all=List.of(viewer.id,owner.id,editor.id);
        var body=expense(owner.id, all,"USD","10.01",1);
        assertEquals(404,outsider.get(path).status());
        assertEquals(404,outsider.write("POST",path,body).status());
        assertEquals(403,viewer.write("POST",path,body).status());
        assertEquals(400,editor.write("POST",path,body,null).status());
        Result created=editor.write("POST",path,body,key);
        assertEquals(201,created.status(),created.data().toString());
        assertEquals(created.data(),editor.write("POST",path,body,key).data());
        assertEquals(409,editor.write("POST",path,expense(owner.id,all,"USD","10.02",2),key).status());
        assertEquals(201,owner.write("POST",path,expense(viewer.id,List.of(owner.id),"KRW","90071992547409",2)).status());
        var result=viewer.get(path).data();
        var summary=rows(result,"summary");
        assertEquals(2,summary.size());
        assertEquals("90071992547409",summary.getFirst().get("total"));
        assertEquals("10.01",summary.getLast().get("total"));
        var usd=rows(result,"expenses").stream().filter(e->e.get("currency").equals("USD")).findFirst().orElseThrow();
        var ids=all.stream().sorted().toList();
        assertEquals(Map.of(ids.get(0),"3.34",ids.get(1),"3.34",ids.get(2),"3.33"),usd.get("shares"));
        assertEquals(3,((Number)result.get("version")).intValue());
        db.update("UPDATE memberships SET role='viewer' WHERE user_id=? AND trip_id=?",editor.id,tr);
        assertEquals(403,editor.write("POST",path,body,key).status());
    }

    @Test void invalidExpensesNeverAdvanceVersion() throws Exception {
        Client owner=actor(null,null);
        String path="/api/trips/"+trip(owner)+"/expenses", id=owner.id;
        for(Object value:List.of(1, "0","-1","1.05","1e2","1000000000000000","1,200")) {
            assertEquals(400,owner.write("POST",path,expense(id,List.of(id),"JPY",value,1)).status());
        }
        for(var body:List.of(expense(id,List.of(id),"USD","0.001",1),expense(id,List.of(id),"XYZ","1",1),
                expense(id,List.of(),"USD","1",1),expense(id,List.of(id,id),"USD","1",1),
                expense(Sql.id(),List.of(id),"USD","1",1),expense(id,List.of(Sql.id()),"USD","1",1))) {
            assertEquals(400,owner.write("POST",path,body).status());
        }
        assertEquals(1,((Number)owner.get(path).data().get("version")).intValue());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM expense_shares",Integer.class));
    }

    @Test void partialSettlementAndReversalAfterExpenseChanges() throws Exception {
        Client a=actor(null,null);
        String tr=trip(a), base="/api/trips/"+tr, path=base+"/expenses", payments=base+"/settlements";
        Client b=actor("editor",tr), viewer=actor("viewer",tr);
        Result created=a.write("POST",path,expense(a.id,List.of(b.id),"EUR","12.30",1));
        String edit=path+"/"+created.data().get("id"), key=Sql.id();
        var transfer=Input.map("version",2,"currency","EUR","senderId",b.id,"recipientId",a.id,"amount","12.31");
        assertEquals(400,b.write("POST",payments,transfer).status());
        transfer.put("amount","2.30");
        assertEquals(403,viewer.write("POST",payments,transfer).status());
        transfer.put("recipientId",b.id);
        assertEquals(400,b.write("POST",payments,transfer).status());
        transfer.put("recipientId",a.id);
        Result paid=b.write("POST",payments,transfer,key);
        assertEquals(201,paid.status());
        assertEquals(paid.data(),b.write("POST",payments,transfer,key).data());
        assertEquals(409,b.write("POST",payments,transfer).status());
        var after=rows(a.get(path).data(),"summary").getFirst();
        assertEquals(List.of(Map.of("senderId",b.id,"recipientId",a.id,"amount","10.00")),after.get("suggestions"));
        assertEquals(409,b.write("DELETE",edit,Map.of("version",2)).status());
        assertEquals(200,a.write("PUT",edit,expense(a.id,List.of(b.id),"EUR","2.30",3)).status());
        assertTrue(rows(rows(a.get(path).data(),"summary").getFirst(),"suggestions").isEmpty());
        assertEquals(200,a.write("DELETE",edit,Map.of("version",4)).status());
        var overpaid=rows(a.get(path).data(),"summary").getFirst();
        assertEquals(List.of(Map.of("senderId",a.id,"recipientId",b.id,"amount","2.30")),overpaid.get("suggestions"));
        String undo=payments+"/"+paid.data().get("id");
        assertEquals(403,viewer.write("DELETE",undo,Map.of("version",5)).status());
        assertEquals(200,b.write("DELETE",undo,Map.of("version",5)).status());
        assertTrue(rows(a.get(path).data(),"summary").isEmpty());
    }

    @Test void partialDollarSettlementLeavesOppositeWonDebtUnchanged() throws Exception {
        Client owner = actor(null, null);
        String trip = trip(owner), base = "/api/trips/" + trip, path = base + "/expenses";
        Client editor = actor("editor", trip);
        assertEquals(201, owner.write("POST", path, expense(editor.id, List.of(owner.id), "KRW", "1501", 1)).status());
        assertEquals(201, owner.write("POST", path, expense(owner.id, List.of(editor.id), "USD", "10.01", 2)).status());
        var before = rows(owner.get(path).data(), "summary");
        assertEquals(2, before.size());
        var won = before.stream().filter(row -> "KRW".equals(row.get("currency"))).findFirst().orElseThrow();
        assertEquals(List.of(Map.of("senderId", owner.id, "recipientId", editor.id, "amount", "1501")), won.get("suggestions"));

        var transfer = Map.of("version", 3, "currency", "USD", "senderId", editor.id,
            "recipientId", owner.id, "amount", "2.30");
        assertEquals(201, editor.write("POST", base + "/settlements", transfer).status());
        var after = rows(editor.get(path).data(), "summary");
        assertEquals(2, after.size());
        assertTrue(after.contains(won), "KRW balances, totals and suggestions must be unchanged");
        var usd = after.stream().filter(row -> "USD".equals(row.get("currency"))).findFirst().orElseThrow();
        assertEquals(List.of(Map.of("senderId", editor.id, "recipientId", owner.id, "amount", "7.71")), usd.get("suggestions"));
    }

    @Test void concurrentSettlementAndExpenseEditCommitOnlyOneLedgerChange() throws Exception {
        Client owner = actor(null,null);
        String tr = trip(owner), base = "/api/trips/"+tr, path = base+"/expenses";
        Client editor = actor("editor",tr);
        Result created = owner.write("POST",path,expense(owner.id,List.of(editor.id),"KRW","12000",1));
        assertEquals(201,created.status());
        String editPath = path+"/"+created.data().get("id");
        var edit = expense(owner.id,List.of(editor.id),"KRW","4000",2);
        var payment = Input.map("version",2,"currency","KRW","senderId",editor.id,
            "recipientId",owner.id,"amount","9000");

        // Both requests are valid at v2. The reduced expense would no longer allow this payment.
        var start = new CyclicBarrier(2);
        Result edited, paid;
        try (var pool = Executors.newFixedThreadPool(2)) {
            var update = pool.submit(() -> {
                start.await(5,TimeUnit.SECONDS);
                return owner.write("PUT",editPath,edit);
            });
            var transfer = pool.submit(() -> {
                start.await(5,TimeUnit.SECONDS);
                return editor.write("POST",base+"/settlements",payment);
            });
            edited = update.get();
            paid = transfer.get();
        }
        boolean paymentWon = paid.status() == 201;
        assertEquals(paymentWon ? 409 : 200,edited.status());
        assertEquals(paymentWon ? 201 : 409,paid.status());
        assertEquals("VERSION_CONFLICT",(paymentWon ? edited : paid).item("error").get("code"));

        var ledger = owner.get(path).data();
        assertEquals(3,((Number)ledger.get("version")).intValue());
        var expenses = rows(ledger,"expenses");
        var payments = rows(ledger,"settlements");
        assertEquals(1,expenses.size());
        assertEquals(paymentWon ? "12000" : "4000",expenses.getFirst().get("amount"));
        assertEquals(paymentWon ? 1 : 0,payments.size());
        if (paymentWon) assertEquals(paid.data().get("id"),payments.getFirst().get("id"));
        assertEquals(List.of(Map.of("senderId",editor.id,"recipientId",owner.id,"amount",paymentWon ? "3000" : "4000")),
            rows(ledger,"summary").getFirst().get("suggestions"));
    }

    @Test void firstExpenseRaceHasOneWinner() throws Exception {
        Client a=actor(null,null);
        String tr=trip(a), path="/api/trips/"+tr+"/expenses";
        Client b=actor("editor",tr);
        var body=expense(a.id,List.of(a.id,b.id),"KRW","1",1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var start=new CountDownLatch(1);
            var first=pool.submit(()->{start.await();return a.write("POST",path,body);});
            var second=pool.submit(()->{start.await();return b.write("POST",path,body);});
            start.countDown();
            assertEquals(List.of(201,409),java.util.stream.Stream.of(first.get().status(),second.get().status()).sorted().toList());
        }
        assertEquals(1,rows(a.get(path).data(),"expenses").size());
        assertEquals(1,db.queryForObject("SELECT sum(amount_minor) FROM expense_shares",Integer.class));
    }

    @Test void mixedSplitsRecalculateDebtWithoutChangingSpend() throws Exception {
        Client a=actor(null,null);
        String tr=trip(a), base="/api/trips/"+tr, path=base+"/expenses", key=Sql.id();
        Client b=actor("editor",tr);
        var ids=List.of(a.id,b.id);
        var body=expense(a.id,ids,"USD","10.01",1);
        var weights=Map.of(a.id,"1",b.id,"2");
        body.put("splitMode","weighted");
        body.put("splitValues",weights);
        var created=b.write("POST",path,body,key);
        assertEquals(201,created.status());
        assertEquals(created.data(),b.write("POST",path,body,key).data());
        String edit=path+"/"+created.data().get("id");
        var item=rows(a.get(path).data(),"expenses").getFirst();
        assertEquals("weighted",item.get("splitMode"));
        assertEquals(weights,item.get("weights"));
        assertEquals(Map.of(a.id,"3.34",b.id,"6.67"),item.get("shares"));
        assertEquals(400,a.write("PUT",edit,expense(a.id,ids,"USD","10.01",2)).status());
        body.put("version",2);
        body.put("splitMode","exact");
        var shares=Map.of(a.id,"2.00",b.id,"8.01");
        body.put("splitValues",shares);
        assertEquals(200,b.write("PUT",edit,body).status());
        item=rows(a.get(path).data(),"expenses").getFirst();
        assertEquals("exact",item.get("splitMode"));
        assertFalse(item.containsKey("weights"));
        assertEquals(shares,item.get("shares"));
        assertEquals(201,b.write("POST",base+"/settlements",Input.map("currency","USD","version",3,
            "senderId",b.id,"recipientId",a.id,"amount","8.01")).status());
        var usd=rows(a.get(path).data(),"summary").getFirst();
        assertEquals("10.01",usd.get("total"));
        assertEquals(List.of(),usd.get("suggestions"));
    }

    @Test void splitInputsMustMatchPeopleAndTotal() throws Exception {
        Client a=actor(null,null);
        String tr=trip(a), path="/api/trips/"+tr+"/expenses";
        Client b=actor("editor",tr);
        var body=expense(a.id,List.of(a.id,b.id),"JPY","3",1);
        for(String mode:List.of("weighted","exact","equal","other")) {
            body.put("splitMode",mode);
            for(Object invalid:List.of(Map.of(a.id,"1"), Map.of(a.id,"1",b.id,"2","extra","2"),
                    Map.of(a.id,"0",b.id,"3"), Map.of(a.id,1,b.id,"2"), Map.of(a.id,"1.5",b.id,"1.5"),
                    Map.of(a.id,"10000",b.id,"1"))) {
                body.put("splitValues",invalid);
                assertEquals(400,a.write("POST",path,body).status());
            }
        }
        body.put("splitMode","exact");
        body.put("splitValues",Map.of(a.id,"1",b.id,"1"));
        assertEquals(400,a.write("POST",path,body).status());
        assertEquals(1,((Number)a.get(path).data().get("version")).intValue());
        assertEquals(Map.of("a",1L,"b",0L),dev.yeomoa.expense.CurrencyLedger.weighted(1,Map.of("b",1,"a",1)));
        long max=99_999_999_999_999L;
        var large=dev.yeomoa.expense.CurrencyLedger.weighted(max,Map.of("a",9999,"b",1));
        assertEquals(max,large.get("a")+large.get("b"));
        assertEquals(10_000_000_000L,large.get("b"));
    }

    @Test void budgetPermissionsReplayAndCurrencyIsolation() throws Exception {
        Client owner=actor(null,null);
        String tr=trip(owner), base="/api/trips/"+tr, path=base+"/expenses", usd=base+"/budgets/USD", key=Sql.id();
        Client editor=actor("editor",tr), viewer=actor("viewer",tr), other=actor(null,null);
        var limit=Input.map("version",1,"amount","10.1");
        assertEquals(404,other.write("PUT",usd,limit).status());
        assertEquals(403,viewer.write("PUT",usd,limit).status());
        assertEquals(400,owner.write("PUT",base+"/budgets/XYZ",limit).status());
        assertEquals(400,owner.write("PUT",base+"/budgets/KRW",limit).status());
        assertEquals(400,owner.write("PUT",usd,Map.of("version",1,"amount","0")).status());
        var saved=editor.write("PUT",usd,limit,key);
        assertEquals(200,saved.status());
        assertEquals(saved.data(),editor.write("PUT",usd,limit,key).data());
        assertEquals(409,owner.write("PUT",usd,limit).status());
        assertEquals(List.of(),viewer.get(path).data().get("summary"));
        assertEquals(200,owner.write("PUT",base+"/budgets/KRW",Map.of("version",2,"amount","5000")).status());
        assertEquals(201,owner.write("POST",path,expense(owner.id,List.of(viewer.id),"USD","11",3)).status());
        assertEquals(409,owner.write("DELETE",usd,Map.of("version",3)).status());
        assertEquals(403,viewer.write("DELETE",usd,Map.of("version",4)).status());
        assertEquals(Map.of("USD","10.10","KRW","5000"),viewer.get(path).data().get("budgets"));
        assertEquals(200,owner.write("DELETE",usd,Map.of("version",4)).status());
        var data=viewer.get(path).data();
        assertEquals(Map.of("KRW","5000"),data.get("budgets"));
        assertEquals("11.00",rows(data,"summary").getFirst().get("total"));
        db.update("UPDATE memberships SET role='viewer' WHERE user_id=? AND trip_id=?",editor.id,tr);
        assertEquals(403,editor.write("PUT",usd,limit,key).status());
    }

    @Test void firstBudgetAndFirstExpenseShareOneVersion() throws Exception {
        Client owner=actor(null,null);
        String tr=trip(owner), base="/api/trips/"+tr;
        Client editor=actor("editor",tr);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var start=new CyclicBarrier(2);
            var budget=pool.submit(()->{ start.await(); return editor.write("PUT",base+"/budgets/KRW",Map.of("version",1,"amount","100")).status(); });
            var cost=pool.submit(()->{ start.await(); return owner.write("POST",base+"/expenses",expense(owner.id,List.of(editor.id),"KRW","33",1)).status(); });
            assertTrue(budget.get()==200 && cost.get()==409 || budget.get()==409 && cost.get()==201);
        }
        assertEquals(2,((Number)owner.get(base+"/expenses").data().get("version")).intValue());
    }
}
