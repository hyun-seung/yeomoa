// Migration scaffold; implementation starts after independent technical design review.
package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(classes={YeomoaApplication.class,ApiIntegrationTest.CommitFaultConfiguration.class},webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"yeomoa.storage.min-free-bytes=0"})
class ApiIntegrationTest {
    static final class CommitFaults {static final AtomicBoolean acknowledgementLost=new AtomicBoolean();}
    @org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods=false)
    static class CommitFaultConfiguration {
        @org.springframework.context.annotation.Bean org.springframework.transaction.PlatformTransactionManager testTransactions(javax.sql.DataSource datasource) {
            return new org.springframework.jdbc.datasource.DataSourceTransactionManager(datasource) {
                @Override protected void doCommit(org.springframework.transaction.support.DefaultTransactionStatus status) {
                    super.doCommit(status); // Actual PostgreSQL commit precedes the deterministic acknowledgement fault.
                    if(CommitFaults.acknowledgementLost.compareAndSet(true,false))throw new org.springframework.transaction.TransactionSystemException("Synthetic commit acknowledgement lost");
                }
            };
        }
    }
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired AuthenticationService auth;
    @Autowired FileStorage storage;
    @Autowired MutationService mutations;
    @Autowired PreparationService tasks;
    @Autowired StaticAssets assets;
    @Autowired LegacyImport importer;
    @Autowired @org.springframework.beans.factory.annotation.Qualifier("security") org.springframework.boot.web.servlet.FilterRegistrationBean<?> admission;
    final JsonMapper json=JsonMapper.builder().build();
    String origin() {return "http://127.0.0.1:"+port;}
    @BeforeEach void reset() throws Exception {
        if(!System.getenv("YEOMOA_JDBC_URL").endsWith("/yeomoa_test") || !System.getenv("YEOMOA_NAMESPACE").endsWith("-test"))throw new IllegalStateException("Dedicated synthetic test target required");
        storage.hook=p->{};auth.hook=p->{};CommitFaults.acknowledgementLost.set(false);storage.keySource=FileStorage::randomKey;storage.degraded.set(false);storage.hashBudgetNanos=TimeUnit.SECONDS.toNanos(5);
        if(admission!=null)((WebConfiguration.Admission)admission.getFilter()).requestBudgetNanos=WebConfiguration.RequestBudget.DEFAULT_NANOS;
        db.execute("TRUNCATE users,trips CASCADE");db.execute("TRUNCATE import_runs,file_garbage");db.update("UPDATE storage_usage SET active_bytes=0");
        for(Path dir:List.of(storage.objects,storage.stages))try(var list=Files.list(dir)){for(Path p:list.toList())Files.delete(p);}
    }
    record Result(int status,Map<String,Object> data,byte[] bytes,HttpHeaders headers) {
        @SuppressWarnings("unchecked") Map<String,Object> item(String key) {return (Map<String,Object>)data.get(key);}
        String id(String key) {return (String)item(key).get("id");}
    }
    class Client {
        final HttpClient http;
        Client() {http=HttpClient.newBuilder().connectTimeout(java.time.Duration.ofSeconds(3)).build();}
        Client(String local) throws Exception {http=HttpClient.newBuilder().localAddress(InetAddress.getByName(local)).connectTimeout(java.time.Duration.ofSeconds(3)).build();}
        String cookie="",csrf="",id;
        Result call(String method,String path,Object body,String key,Map<String,String> overrides) throws Exception {
            byte[] bytes=body==null?new byte[0]:body instanceof byte[] b?b:MutationService.json(body).getBytes(StandardCharsets.UTF_8);
            Map<String,String> headers=new LinkedHashMap<>(Map.of("Origin",origin(),"Cookie",cookie,"X-CSRF-Token",csrf));
            if(body!=null)headers.put("Content-Type",body instanceof byte[]?"image/png":"application/json");if(key!=null)headers.put("Idempotency-Key",key);headers.putAll(overrides);
            HttpRequest.Builder b=HttpRequest.newBuilder(URI.create(origin()+path)).timeout(java.time.Duration.ofSeconds(10)).method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofByteArray(bytes));headers.forEach(b::header);
            HttpResponse<byte[]> response=http.send(b.build(),HttpResponse.BodyHandlers.ofByteArray());
            response.headers().firstValue("set-cookie").ifPresent(c->cookie=c.split(";")[0]);
            Map<String,Object> parsed=new LinkedHashMap<>();if(response.body().length>0 && response.headers().firstValue("content-type").orElse("").contains("application/json"))parsed=json.readValue(response.body(),Map.class);
            if(parsed.get("csrf") instanceof String s)csrf=s;
            return new Result(response.statusCode(),parsed,response.body(),response.headers());
        }
        Result get(String path) throws Exception {return call("GET",path,null,null,Map.of());}
        Result write(String method,String path,Object body,String key) throws Exception {return call(method,path,body,key,Map.of());}
        Result write(String method,String path,Object body) throws Exception {return write(method,path,body,Sql.id());}
        Result upload(String path,byte[] bytes,String key,String mime,String name) throws Exception {return call("POST",path,bytes,key,Map.of("Content-Type",mime,"X-File-Name",URLEncoder.encode(name,StandardCharsets.UTF_8).replace("+","%20")));}
    }
    @Test void illustratedUiServesOnlyExactPublicWebpWithGetHeadAndSecurityHeaders() throws Exception {
        Client c=new Client();
        for(String name:List.of("tokyo","sky","places")) {
            String path="/"+name+".webp";
            byte[] expected=new org.springframework.core.io.ClassPathResource("static"+path).getContentAsByteArray();
            Result get=c.get(path),head=c.call("HEAD",path,null,null,Map.of());
            assertEquals(200,get.status());assertEquals(200,head.status());
            assertArrayEquals(expected,get.bytes());assertEquals(0,head.bytes().length);
            for(Result response:List.of(get,head)) {
                assertEquals("image/webp",response.headers().firstValue("content-type").orElse(""));
                assertEquals(Integer.toString(expected.length),response.headers().firstValue("content-length").orElse(""));
                assertEquals("nosniff",response.headers().firstValue("x-content-type-options").orElse(""));
                assertTrue(response.headers().firstValue("content-security-policy").orElse("").contains("default-src 'self'"));
            }
            assertEquals(404,c.write("POST",path,Map.of()).status());
        }
        for(String path:List.of("/preview/v3/tokyo.webp","/public/tokyo.webp","/unknown.webp","/tokyo.webp/extra","/sky.webp.bak","/docs/operations.md"))assertEquals(404,c.get(path).status());
    }
    @Test void presentationAndOtherPublicAssetsKeepExactBytesMimeAndHeadAndRejectUnlistedPaths() throws Exception {
        Client c=new Client();
        Map<String,String> types=Map.of("/presentation.js","text/javascript;charset=utf-8",
            "/app.js","text/javascript;charset=utf-8","/maps.js","text/javascript;charset=utf-8",
            "/offline.js","text/javascript;charset=utf-8","/sw.js","text/javascript;charset=utf-8",
            "/app.css","text/css;charset=utf-8","/assets/brand/yeomoa-icon.png","image/png");
        for(var asset:types.entrySet()) {
            byte[] expected=new org.springframework.core.io.ClassPathResource("static"+asset.getKey()).getContentAsByteArray();
            Result get=c.get(asset.getKey()),head=c.call("HEAD",asset.getKey(),null,null,Map.of());
            assertArrayEquals(expected,get.bytes());assertEquals(0,head.bytes().length);
            for(Result response:List.of(get,head)) {
                assertEquals(200,response.status());
                assertEquals(asset.getValue(),response.headers().firstValue("content-type").orElseThrow());
                assertEquals(Integer.toString(expected.length),response.headers().firstValue("content-length").orElseThrow());
                assertEquals("no-store",response.headers().firstValue("cache-control").orElseThrow());
                assertEquals("nosniff",response.headers().firstValue("x-content-type-options").orElseThrow());
            }
        }
        for(String method:List.of("POST","PUT","PATCH","DELETE")) {
            Result rejected=c.write(method,"/presentation.js",Map.of());
            assertEquals(404,rejected.status());assertEquals("NOT_FOUND",rejected.item("error").get("code"));
        }
        for(String path:List.of("/public/presentation.js","/static/presentation.js","/preview/presentation.js",
                "/presentation.js/extra","/presentation.js.bak","/Presentation.js","/ApiController.java")) {
            Result rejected=c.get(path),head=c.call("HEAD",path,null,null,Map.of());
            assertEquals(404,rejected.status());assertEquals("NOT_FOUND",rejected.item("error").get("code"));
            assertEquals(404,head.status());assertEquals(0,head.bytes().length);
        }
    }
    @Test void documentsLoadPresentationBeforeAppAndPreserveOptionalNonceOnGetAndHead() throws Exception {
        Client c=new Client();
        for(String path:List.of("/","/index.html")) {
            Result get=c.get(path),head=c.call("HEAD",path,null,null,Map.of());
            String html=new String(get.bytes(),StandardCharsets.UTF_8);
            assertEquals(200,get.status());assertEquals(200,head.status());assertEquals(0,head.bytes().length);
            assertEquals("text/html;charset=utf-8",get.headers().firstValue("content-type").orElseThrow());
            assertEquals(Integer.toString(get.bytes().length),head.headers().firstValue("content-length").orElseThrow());
            assertFalse(html.contains("<!--maps-script-->"));assertFalse(html.contains("nonce="));
            assertTrue(html.contains("<script src=\"maps.js\" defer></script>"));
            String presentation="<script src=\"presentation.js\" defer></script>",app="<script src=\"app.js\" defer></script>";
            assertTrue(html.contains(presentation));assertTrue(html.contains(app));
            assertTrue(html.indexOf(presentation)<html.indexOf(app));
        }
        var settings=new WebConfiguration.MapsSettings(true,"synthetic_browser_value_only","0123456789abcdef",true,"https://example.com/terms","https://example.com/privacy");
        var filter=new WebConfiguration.Admission(auth,storage,settings);
        for(String path:List.of("/","/index.html")) {
            int renderedLength=0;
            for(String method:List.of("GET","HEAD")) {
                var request=new org.springframework.mock.web.MockHttpServletRequest(method,path);request.addHeader("Host","localhost");
                var response=new org.springframework.mock.web.MockHttpServletResponse();
                filter.doFilter(request,response,(input,output)->assets.serve(path,method,request,response));
                String nonce=(String)request.getAttribute("yeomoa.nonce");
                assertNotNull(nonce);assertFalse(nonce.isEmpty());
                assertTrue(response.getHeader("Content-Security-Policy").contains("'nonce-"+nonce+"'"));
                assertEquals("no-store",response.getHeader("Cache-Control"));
                assertEquals(org.springframework.http.MediaType.parseMediaType("text/html;charset=utf-8"),
                    org.springframework.http.MediaType.parseMediaType(response.getContentType()));
                if(method.equals("HEAD")) {
                    assertEquals(0,response.getContentAsByteArray().length);
                    assertEquals(renderedLength,response.getContentLengthLong());
                }
                else {
                    renderedLength=response.getContentAsByteArray().length;
                    assertEquals(renderedLength,response.getContentLengthLong());
                    String html=response.getContentAsString();
                    assertTrue(html.contains("<style nonce=\""+nonce+"\"></style>"));
                    List<String> scripts=new ArrayList<>();
                    var matcher=java.util.regex.Pattern.compile("<script nonce=\"([^\"]+)\" src=\"([^\"]+)\" defer></script>").matcher(html);
                    while(matcher.find()) {assertEquals(nonce,matcher.group(1));scripts.add(matcher.group(2));}
                    assertEquals(List.of("maps.js","presentation.js","offline.js","app.js"),scripts);
                }
            }
        }
    }
    @Test void offlineReaderHasPrivateBlobSupportAndNoGoogleScript() throws Exception {
        Client c=new Client();Result get=c.get("/offline.html"),head=c.call("HEAD","/offline.html",null,null,Map.of());
        assertEquals(200,get.status());assertEquals(200,head.status());assertEquals(0,head.bytes().length);
        String html=new String(get.bytes(),StandardCharsets.UTF_8);
        assertTrue(html.contains("/offline.js"));assertFalse(html.contains("maps.js"));
        assertTrue(get.headers().firstValue("content-security-policy").orElseThrow().contains("img-src 'self' blob:"));
        assertTrue(get.headers().firstValue("content-security-policy").orElseThrow().contains("frame-src 'self' blob:"));
        assertEquals(404,c.write("POST","/offline.html",Map.of()).status());
        for(String path:List.of("/public/offline.js","/sw.js/extra","/offline.html.bak"))assertEquals(404,c.get(path).status());
    }
    @Test void atlasMarksArePrivateIncludingReplayAndMembershipChanges() throws Exception {
        Client owner=actor(null,null);
        String id=trip(owner), path="/api/trips/"+id+"/atlas", key=Sql.id();
        Client viewer=actor("viewer",id), stranger=actor(null,null);
        var data=Input.map("visited",true,"sourceKey","destination","revision","1","version",0,"region","42");
        assertEquals(404,stranger.get(path).status());
        assertEquals(404,stranger.write("PUT",path,data).status());
        assertEquals(400,viewer.write("PUT",path,Input.map("visited",true,"sourceKey","destination","revision","1","version",0,"region","XYZ")).status());
        assertEquals(400,viewer.write("PUT",path,data,null).status());
        assertEquals(200,viewer.write("PUT",path,data,key).status());
        assertEquals("true",viewer.write("PUT",path,data,key).headers().firstValue("Idempotency-Replayed").orElse(""));
        assertEquals(409,viewer.write("PUT",path,data).status());
        assertEquals(List.of(),owner.get("/api/atlas").data().get("marks"));
        assertEquals(1,((List<?>)viewer.get("/api/atlas").data().get("marks")).size());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM trip_history",Integer.class));
        db.update("DELETE FROM memberships WHERE user_id=? AND trip_id=?",viewer.id,id);
        assertEquals(404,viewer.write("PUT",path,data,key).status());
        assertEquals(List.of(),viewer.get("/api/atlas").data().get("marks"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM atlas_marks",Integer.class));
    }

    @Test void atlasPreservesConfirmedRegionAndAllowsCancellationAfterPlanDeletion() throws Exception {
        Client c=actor(null,null);
        String id=trip(c), base="/api/trips/"+id, path=base+"/atlas", plans=base+"/itinerary";
        assertEquals(201,c.write("POST",plans,plan(1,"2027-01-21","서울")).status());
        String planId=planId(c,plans,0);
        var data=Input.map("visited",true,"sourceKey","plan:"+planId,"revision","1:0","version",0,"region","11");
        assertEquals(409,c.write("PUT",path,data).status());
        data.put("revision","2:0");
        assertEquals(200,c.write("PUT",path,data).status());
        assertEquals(200,c.write("DELETE",plans+"/"+planId,Map.of("version",2)).status());
        assertTrue(c.get("/api/atlas").data().get("marks").toString().contains("서울"));
        data.put("region",null);
        data.put("visited",false);
        assertEquals(404,c.write("PUT",path,data).status());
        data.put("version",1);
        assertEquals(200,c.write("PUT",path,data).status());
        assertEquals(409,c.write("PUT",path,data).status());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM atlas_marks WHERE region IS NOT NULL",Integer.class));
    }

    @Test void atlasLocationOnlyAndConcurrentWrites() throws Exception {
        Client c=actor(null,null);
        String id=trip(c), path="/api/trips/"+id+"/atlas";
        var body=Input.map("sourceKey","destination","revision","1","region","11","visited",false,"version",0);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var start=new CountDownLatch(1);
            var a=pool.submit(()->{start.await();return c.write("PUT",path,body);});
            var b=pool.submit(()->{start.await();return c.write("PUT",path,body);});
            start.countDown();
            assertEquals(List.of(200,409),java.util.stream.Stream.of(a.get().status(),b.get().status()).sorted().toList());
        }
        assertEquals(0,db.queryForObject("SELECT count(*) FROM atlas_marks WHERE visited",Integer.class));
        body.put("version",1);body.put("visited",true);
        assertEquals(200,c.write("PUT",path,body).status());
        assertEquals(1,db.queryForObject("SELECT count(*) FROM atlas_marks WHERE visited",Integer.class));
    }

    private Map<String,Object> expense(String payer, List<String> participants, String currency, Object amount, int version) {
        return Input.map("title","저녁 식사","spentOn","2026-03-14","category","food","payerId",payer,
            "participantIds",participants,"currency",currency,"amount",amount,"version",version);
    }
    @SuppressWarnings("unchecked")
    private List<Map<String,Object>> rows(Map<String,Object> data,String key) {
        return (List<Map<String,Object>>)data.get(key);
    }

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

    private String setPassword(Client c) {
        String value=Sql.id();
        db.update("UPDATE users SET credential=? WHERE id=?",auth.passwords.encode(value),c.id);
        return value;
    }

    @Test void profileReplayConflictAndPasswordRotationInvalidateAllSessions() throws Exception {
        Client a=actor(null,null), other=actor(null,null);
        db.update("UPDATE sessions SET user_id=? WHERE user_id=?",a.id,other.id);
        String current=setPassword(a), next=Sql.id(), key=Sql.id(), profile="/api/account/profile";
        var name=Map.of("displayName","새 이름","version",1);
        assertEquals(403,a.call("PUT",profile,name,key,Map.of("X-CSRF-Token",auth.token())).status());
        assertEquals(200,a.write("PUT",profile,name,key).status());
        assertEquals("새 이름",a.write("PUT",profile,name,key).item("user").get("displayName"));
        assertEquals(409,other.write("PUT",profile,name).status());
        assertEquals(400,a.write("PUT",profile,Map.of("displayName","  ","version",2)).status());
        String path="/api/account/password";
        var change=Input.map("currentPassword",Sql.id(),"newPassword",next,"version",2);
        assertEquals(400,a.write("PUT",path,change).status());
        change.put("currentPassword",current);
        assertEquals(200,a.write("PUT",path,change).status());
        assertEquals(401,other.get("/api/trips").status());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM sessions WHERE user_id=?",Integer.class,a.id));
        assertEquals(1,db.queryForObject("SELECT count(*) FROM idempotency WHERE actor_id=?",Integer.class,a.id));
        Client login=new Client("127.0.0.45"); login.get("/api/session");
        String username="u"+a.id;
        assertEquals(401,login.write("POST","/api/login",Map.of("username",username,"password",current)).status());
        assertEquals(200,login.write("POST","/api/login",Map.of("username",username,"password",next)).status());
    }

    @Test void loginVerifiedBeforePasswordRotationCannotCreateAnotherSession() throws Exception {
        Client c=actor(null,null), login=new Client("127.0.0.46");
        String pass=setPassword(c);
        login.get("/api/session");
        var verified=new CountDownLatch(1);
        var release=new CountDownLatch(1);
        auth.hook=event->{
            if(event.equals("passwordComplete")) {
                verified.countDown();
                try { release.await(7,TimeUnit.SECONDS); } catch(InterruptedException ex) { Thread.currentThread().interrupt(); }
            }
        };
        try(var pool=Executors.newSingleThreadExecutor()) {
            var pending=pool.submit(()->login.write("POST","/api/login",Map.of("username","u"+c.id,"password",pass)));
            try {
                assertTrue(verified.await(5,TimeUnit.SECONDS));
                assertEquals(200,c.write("PUT","/api/account/password",Input.map("currentPassword",pass,"newPassword",Sql.id(),"version",1)).status());
            } finally { release.countDown(); }
            assertEquals(401,pending.get().status());
            assertEquals(401,login.get("/api/trips").status());
        } finally { auth.hook=event->{}; }
    }

    @Test void withdrawalRequiresExplicitSuccessorAndPreservesSharedBalances() throws Exception {
        Client a=actor(null,null);
        String pass=setPassword(a), tr=trip(a), base="/api/trips/"+tr;
        Client b=actor("editor",tr);
        String solo=trip(a);
        a.write("POST",base+"/tasks",Map.of("name","개인 자료","scope","private"));
        a.write("POST",base+"/tasks",Map.of("name","공동 자료","assigneeId",a.id));
        assertEquals(201,a.write("POST",base+"/expenses",expense(a.id,List.of(b.id),"KRW","7000",1)).status());
        assertEquals(2,rows(a.get("/api/account").data(),"managed").size());
        var own=Input.map("id",solo,"version",1,"successor",null);
        var shared=Input.map("id",tr,"version",1,"successor",null);
        var body=Input.map("currentPassword",pass,"confirm","회원 탈퇴","version",1,"managed",List.of(own,shared));
        assertEquals(409,a.write("DELETE","/api/account",body).status());
        assertEquals(200,a.get("/api/trips/"+solo).status());
        shared.put("successor",Sql.id());
        assertEquals(409,a.write("DELETE","/api/account",body).status());
        shared.put("successor",b.id);
        assertEquals(200,a.write("DELETE","/api/account",body).status());
        assertEquals(401,a.get(base).status());
        assertEquals("admin",b.get(base).item("trip").get("role"));
        assertEquals(1,rows(b.get(base+"/members").data(),"members").size());
        var tasks=rows(b.get(base+"/tasks").data(),"tasks");
        assertEquals(1,tasks.size()); assertNull(tasks.getFirst().get("assigneeId"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM tasks WHERE scope='private'",Integer.class));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM trips WHERE id=?",Integer.class,solo));
        assertEquals("7000",rows(b.get(base+"/expenses").data(),"summary").getFirst().get("total"));
        var item=rows(b.get(base+"/expenses").data(),"expenses").getFirst();
        assertEquals(409,b.write("PUT",base+"/expenses/"+item.get("id"),expense(b.id,List.of(b.id),"KRW","1",2)).status());
        assertEquals(400,b.write("POST",base+"/expenses",expense(a.id,List.of(b.id),"KRW","1",2)).status());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM idempotency WHERE actor_id=?",Integer.class,a.id));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM users WHERE username=? OR (id=? AND credential<>'')",Integer.class,"u"+a.id,a.id));
    }

    @Test void pendingWithdrawalCannotDeleteNewlySharedTravelAndParticipantCanLeave() throws Exception {
        Client owner=actor(null,null), member=actor(null,null);
        String tripId=trip(owner), path="/api/trips/"+tripId;
        String ownerPassword=setPassword(owner), memberPassword=setPassword(member);
        var preview=rows(owner.get("/api/account").data(),"managed").getFirst();
        assertTrue(((List<?>)preview.get("others")).isEmpty());
        var selected=Input.map("id",tripId,"version",1,"successor",null);
        var stale=Input.map("version",1,"confirm","회원 탈퇴","currentPassword",ownerPassword,"managed",List.of(selected));
        var invitation=owner.write("POST",path+"/invitations",Map.of("role","editor")).item("invitation");
        assertTrue(member.write("POST","/api/invitations/accept",Map.of("token",invitation.get("token"))).status()<300);
        assertEquals(409,owner.write("DELETE","/api/account",stale).status());
        assertEquals("admin",owner.get(path).item("trip").get("role"));
        String rolePath=path+"/members/"+member.id, key=Sql.id();
        var viewer=Map.of("version",1,"role","viewer");
        assertEquals(200,owner.write("PUT",rolePath,viewer,key).status());
        db.update("INSERT INTO atlas_marks(trip_id,user_id,source_key,visited) VALUES(?,?,'destination',false)",tripId,member.id);
        var leave=Input.map("version",1,"confirm","회원 탈퇴","currentPassword",memberPassword,"managed",List.of());
        assertEquals(200,member.write("DELETE","/api/account",leave).status());
        assertEquals(401,member.get(path).status());
        assertEquals(404,owner.write("PUT",rolePath,viewer,key).status());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM atlas_marks WHERE user_id=?",Integer.class,member.id));
        assertEquals(1,rows(owner.get(path+"/members").data(),"members").size());
        assertEquals("admin",owner.get(path).item("trip").get("role"));
        assertEquals(200,owner.write("DELETE",path,Map.of("name","가상 여행","version",1)).status());
    }

    @Test void personalArchiveAndCopyPreserveOnlyVisiblePlanningData() throws Exception {
        Client a=actor(null,null), outsider=actor(null,null);
        String tr=a.write("POST","/api/trips",Input.map("name","첫 여행","destination","서울","startDate","2028-02-28","endDate","2028-03-01")).id("trip");
        Client b=actor("viewer",tr);
        String base="/api/trips/"+tr, key=Sql.id();
        var archive=Map.of("archived",true,"version",1);
        assertEquals(404,outsider.write("PUT",base+"/archive",archive).status());
        assertEquals(200,b.write("PUT",base+"/archive",archive,key).status());
        assertEquals(200,b.write("PUT",base+"/archive",archive,key).status());
        assertEquals(409,b.write("PUT",base+"/archive",archive).status());
        assertEquals(false,rows(a.get("/api/trips").data(),"trips").getFirst().get("archived"));
        assertEquals(true,rows(b.get("/api/trips").data(),"trips").getFirst().get("archived"));
        assertEquals(200,b.write("PUT",base+"/archive",Map.of("archived",false,"version",2)).status());
        a.write("POST",base+"/tasks",Map.of("name","비공개","scope","private"));
        a.write("POST",base+"/tasks",Map.of("name","공동 준비","status","done","assigneeId",a.id));
        reservation(a,tr);
        var entry=plan(1,"2028-02-29","산책");
        String place=a.write("POST",base+"/places",Map.of("name","공원")).id("place");
        entry.put("placeId",place);
        assertEquals(201,a.write("POST",base+"/itinerary",entry).status());
        var copy=Map.of("version",1,"name","다시 서울","startDate","2030-01-01");
        assertEquals(404,outsider.write("POST",base+"/copy",copy).status());
        String copyKey=Sql.id();
        Result saved=b.write("POST",base+"/copy",copy,copyKey);
        assertEquals(201,saved.status(),saved.data().toString());
        assertEquals(saved.data(),b.write("POST",base+"/copy",copy,copyKey).data());
        assertEquals("2030-01-03",saved.item("trip").get("endDate"));
        String target="/api/trips/"+saved.id("trip");
        assertEquals(404,a.get(target).status());
        assertEquals("admin",b.get(target).item("trip").get("role"));
        var tasks=rows(b.get(target+"/tasks").data(),"tasks");
        assertEquals(1,tasks.size()); assertEquals("todo",tasks.getFirst().get("status"));
        assertNull(tasks.getFirst().get("assigneeId"));
        assertTrue(rows(b.get(target+"/reservations").data(),"reservations").isEmpty());
        var copied=plans(b,target+"/itinerary").getFirst();
        assertEquals("2030-01-02",copied.get("day"));
        assertNotEquals(place,copied.get("placeId"));
        assertEquals(rows(b.get(target+"/places").data(),"places").getFirst().get("id"),copied.get("placeId"));
        var deletion=Map.of("name","첫 여행","version",1);
        assertEquals(403,b.write("DELETE",base,deletion).status());
        assertEquals(409,a.write("DELETE",base,deletion).status());
    }

    @Test void copyRejectsMissingCivilTimeAndRollsBackInsteadOfShiftingTheClock() throws Exception {
        Client owner=actor(null,null);
        String source=owner.write("POST","/api/trips",Input.map("name","뉴욕","destination","뉴욕",
            "startDate","2026-03-07","endDate","2026-03-07")).id("trip");
        String base="/api/trips/"+source, key=Sql.id();
        var entry=plan(1,"2026-03-07","심야 이동");
        entry.put("zone","America/New_York");
        entry.put("localTime","02:30");
        assertEquals(201,owner.write("POST",base+"/itinerary",entry).status());
        assertEquals(201,owner.write("POST",base+"/tasks",taskBody).status());
        var request=Input.map("version",1,"name","새 여행","startDate","2026-03-08");
        var failure=owner.write("POST",base+"/copy",request,key);
        assertEquals(400,failure.status());
        assertEquals("INVALID_LOCAL_TIME",failure.item("error").get("code"));
        assertEquals(1,rows(owner.get("/api/trips").data(),"trips").size());
        assertEquals(1,db.queryForObject("SELECT count(*) FROM tasks",Integer.class));
        assertEquals("2026-03-07",plans(owner,base+"/itinerary").getFirst().get("day"));
        request.put("startDate","2026-03-09");
        Result valid=owner.write("POST",base+"/copy",request,key);
        assertEquals(201,valid.status());
        var plan=plans(owner,"/api/trips/"+valid.id("trip")+"/itinerary").getFirst();
        assertEquals("2026-03-09",plan.get("day"));
        assertEquals("02:30",plan.get("localTime"));
        assertEquals("America/New_York",plan.get("zone"));
    }

    @Test void withdrawalScrubsAuthorOnOtherEditorsPlaceReplaysWithoutReplacingTheRevision() throws Exception {
        Client author=actor(null,null);
        String password=setPassword(author), id=trip(author), path="/api/trips/"+id+"/places";
        Client editor=actor("editor",id);
        String place=author.write("POST",path,Map.of("name","공원")).id("place");
        String key=Sql.id(), item=path+"/"+place;
        var update=Map.of("name","강변 공원","version",1);
        var original=editor.write("PUT",item,update,key);
        assertEquals(author.id,original.item("place").get("creatorName"));
        assertEquals(200,editor.write("PUT",item,Map.of("name","강변 산책로","version",2)).status());
        var choice=Map.of("id",id,"version",1,"successor",editor.id);
        assertEquals(200,author.write("DELETE","/api/account",Input.map("version",1,"currentPassword",password,
            "managed",List.of(choice),"confirm","회원 탈퇴")).status());
        var replay=editor.write("PUT",item,update,key);
        assertEquals(200,replay.status());
        assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElse(""));
        assertEquals("탈퇴한 동행",replay.item("place").get("creatorName"));
        assertEquals(place,replay.id("place"));
        assertEquals(2,((Number)replay.item("place").get("version")).intValue());
        assertEquals("강변 공원",replay.item("place").get("name"));
        assertEquals("강변 산책로",editor.get(item).item("place").get("name"));
    }

    @Test void soloDeletionRetiresAttachmentsAndGuardsReplay() throws Exception {
        Client a=actor(null,null);
        String tr=trip(a), base="/api/trips/"+tr, key=Sql.id();
        String files=path(tr,reservation(a,tr));
        byte[] png=Files.readAllBytes(Path.of("/fixtures/pixel.png"));
        assertEquals(201,a.upload(files,png,Sql.id(),"image/png","solo.png").status());
        assertEquals(201,a.write("POST",base+"/expenses",expense(a.id,List.of(a.id),"JPY","500",1)).status());
        assertEquals(400,a.write("DELETE",base,Map.of("version",1,"name","다른 여행")).status());
        assertEquals(409,a.write("DELETE",base,Map.of("version",2,"name","가상 여행")).status());
        var body=Map.of("version",1,"name","가상 여행");
        assertEquals(200,a.write("DELETE",base,body,key).status());
        assertEquals(200,a.write("DELETE",base,body,key).status());
        assertEquals(404,a.get(base).status());
        assertEquals(0L,db.queryForObject("SELECT active_bytes FROM storage_usage",Long.class));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM file_garbage",Integer.class));
        try(var objects=Files.list(storage.objects)) { assertEquals(0,objects.count()); }
    }

    Client actor(String role,String trip) throws Exception {
        Client c=new Client();c.id=Sql.id();String raw=auth.token();c.cookie="yeomoa_session="+raw;c.csrf=auth.token();
        db.update("INSERT INTO users VALUES(?,?,?,?)",c.id,"u"+c.id,c.id,auth.dummy);
        db.update("INSERT INTO sessions VALUES(?,?,?,?)",AuthenticationService.digest(raw),c.id,c.csrf,System.currentTimeMillis()+3600000);
        if(trip!=null)db.update("INSERT INTO memberships(trip_id,user_id,role) VALUES(?,?,?)",trip,c.id,role);return c;
    }
    final Map<String,Object> tripBody=Input.map("name","가상 여행","destination","가상 도시","startDate",null,"endDate",null);
    @Test void mapsLinksSaveOnlyIdPreserveManualDataAndSupportOmissionUnlinkAndLostAckReplay() throws Exception {
        Client c=actor(null,null);String tr=trip(c),base="/api/trips/"+tr+"/places",key=Sql.id();
        Map<String,Object> body=Input.map("name","직접 지은 이름","address","직접 쓴 주소","category","cafe","googlePlaceId","Synthetic_Id-123");
        CommitFaults.acknowledgementLost.set(true);assertEquals(500,c.write("POST",base,body,key).status());
        Result replay=c.write("POST",base,body,key);assertEquals(201,replay.status());assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElse(""));
        String path=base+"/"+replay.id("place");assertEquals("Synthetic_Id-123",replay.item("place").get("googlePlaceId"));assertEquals("직접 쓴 주소",replay.item("place").get("address"));
        assertEquals(200,c.write("PUT",path,Input.map("name","내 변경","address","내 주소","version",1)).status());
        assertEquals("Synthetic_Id-123",c.get(path).item("place").get("googlePlaceId"));
        Map<String,Object> unlink=Input.map("name","내 변경","address","내 주소","googlePlaceId",null,"version",2);
        String unlinkKey=Sql.id();CommitFaults.acknowledgementLost.set(true);assertEquals(500,c.write("PUT",path,unlink,unlinkKey).status());assertEquals(200,c.write("PUT",path,unlink,unlinkKey).status());
        assertNull(c.get(path).item("place").get("googlePlaceId"));assertEquals("내 주소",c.get(path).item("place").get("address"));
        for(Object bad:List.of("","bad&key=x","x".repeat(256),123))assertEquals(400,c.write("POST",base,Input.map("name","가상","googlePlaceId",bad)).status());
        for(String field:List.of("location","displayName","formattedAddress","businessStatus","attributions"))assertEquals(400,c.write("POST",base,Input.map("name","가상",field,"PROVIDER_MUST_NOT_PERSIST")).status());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM idempotency WHERE response_text LIKE '%PROVIDER_MUST_NOT_PERSIST%'",Integer.class));
        assertEquals(1,db.queryForObject("SELECT count(*) FROM places",Integer.class));
    }
    @Test void mapsLinksEnforceCurrentRoleSameTripOriginAndConcurrentCas() throws Exception {
        Client c=actor(null,null);String tr=trip(c),base="/api/trips/"+tr+"/places";Client editor=actor("editor",tr),viewer=actor("viewer",tr),outside=actor(null,null);
        String id=c.write("POST",base,Map.of("name","보존 이름")).id("place"),path=base+"/"+id;
        Map<String,Object> body=Input.map("name","보존 이름","googlePlaceId","Synthetic_A","version",1);
        assertEquals(403,viewer.write("PUT",path,body).status());assertEquals(404,outside.get(path).status());
        assertEquals(404,outside.write("PUT","/api/trips/"+trip(outside)+"/places/"+id,body).status());
        assertEquals(403,c.call("PUT",path,body,Sql.id(),Map.of("Origin","https://foreign.invalid")).status());
        assertEquals(403,c.call("PUT",path,body,Sql.id(),Map.of("X-CSRF-Token","wrong")).status());
        try(var pool=Executors.newFixedThreadPool(2)) {
            CountDownLatch start=new CountDownLatch(1);
            Future<Result> link=pool.submit(()->{start.await();return c.write("PUT",path,body);});
            Future<Result> manual=pool.submit(()->{start.await();return editor.write("PUT",path,Map.of("name","다른 편집","version",1));});start.countDown();
            assertEquals(List.of(200,409),java.util.stream.Stream.of(link.get().status(),manual.get().status()).sorted().toList());
        }
        Map<String,Object> current=c.get(path).item("place");Map<String,Object> update=Input.map("name",current.get("name"),"version",2,"googlePlaceId","Synthetic_B");String key=Sql.id();
        assertEquals(200,editor.write("PUT",path,update,key).status());db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,editor.id);
        assertEquals(403,editor.write("PUT",path,update,key).status());db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",tr,editor.id);assertEquals(404,editor.write("PUT",path,update,key).status());
        assertEquals("Synthetic_B",viewer.get(path).item("place").get("googlePlaceId"));
    }
    @Test void mapsDisabledConfigAndProtectedResponsesKeepStrictPoliciesAndForwardV4PreservesV3() throws Exception {
        Client c=actor(null,null);assertEquals(401,new Client().get("/api/maps-config").status());
        assertEquals(Map.of("enabled",false),c.get("/api/maps-config").data());assertEquals("no-store",c.get("/api/maps-config").headers().firstValue("cache-control").orElse(""));
        Result html=c.get("/");assertEquals(200,html.status());assertTrue(new String(html.bytes(),StandardCharsets.UTF_8).contains("src=\"maps.js\""));assertFalse(html.headers().firstValue("content-security-policy").orElse("").contains("googleapis"));assertEquals("no-referrer",html.headers().firstValue("referrer-policy").orElse(""));assertEquals(200,c.get("/maps.js").status());
        var settings=new WebConfiguration.MapsSettings(true,"synthetic_browser_value_only","0123456789abcdef",true,"https://example.com/terms","https://example.com/privacy");assertTrue(settings.ready());
        assertFalse(new WebConfiguration.MapsSettings(false,settings.browserKey(),settings.mapId(),true,settings.termsUrl(),settings.privacyUrl()).client().containsKey("browserKey"));
        assertFalse(new WebConfiguration.MapsSettings(true,settings.browserKey(),settings.mapId(),false,settings.termsUrl(),settings.privacyUrl()).ready());
        assertFalse(new WebConfiguration.MapsSettings(true,"","DEMO_MAP_ID",true,"","").ready());
        var filter=new WebConfiguration.Admission(auth,storage,settings);
        for(String uri:List.of("/","/index.html","/app.js","/maps.js","/api/maps-config","/api/trips/t/reservations/r/attachments/a/content")) {
            var request=new org.springframework.mock.web.MockHttpServletRequest("GET",uri);request.addHeader("Host","localhost");
            var response=new org.springframework.mock.web.MockHttpServletResponse();filter.doFilter(request,response,(input,output)->{});
            boolean document=List.of("/","/index.html").contains(uri);
            assertEquals(document,response.getHeader("Content-Security-Policy").contains("googleapis"));assertEquals(document?"strict-origin":"no-referrer",response.getHeader("Referrer-Policy"));
            if(document)assertNotNull(request.getAttribute("yeomoa.nonce"));
        }
        String schema="maps_upgrade_"+Sql.id().replace("-","");
        try {
            var config=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource()).schemas(schema).defaultSchema(schema).locations("classpath:db/migration");config.target("3").load().migrate();
            db.update("INSERT INTO "+schema+".users VALUES('u','synthetic','가상','dummy')");db.update("INSERT INTO "+schema+".trips(id,name,destination,created_at) VALUES('t','가상','가상',0)");
            db.update("INSERT INTO "+schema+".places(id,trip_id,creator_id,name,address,created_at) VALUES('p','t','u','원래 이름','원래 주소',0)");
            db.update("INSERT INTO "+schema+".itinerary_versions(trip_id) VALUES('t')");
            db.update("INSERT INTO "+schema+".itinerary_entries(id,trip_id,creator_id,day,title,place_id,place_name,position,created_at) VALUES('e','t','u','2027-01-21','내 일정','p','원래 이름',0,0)");
            config.target("latest").load().migrate();assertNull(db.queryForObject("SELECT google_place_id FROM "+schema+".places",String.class));assertEquals("원래 주소",db.queryForObject("SELECT address FROM "+schema+".places",String.class));assertEquals("내 일정",db.queryForObject("SELECT title FROM "+schema+".itinerary_entries",String.class));
            assertEquals(4,db.queryForObject("SELECT count(*) FROM "+schema+".flyway_schema_history WHERE success AND version IN ('1','2','3','4')",Integer.class));
        }finally{db.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");}
    }
    final Map<String,Object> taskBody=Input.map("name","가상 준비","status","todo","scope","shared","dueDate",null,"assigneeId",null);
    Map<String,Object> plan(long version,String day,String title) {return Input.map("version",version,"day",day,"title",title,"placeId",null,"localTime",null,"zone",null,"durationMinutes",null);}
    @SuppressWarnings("unchecked") List<Map<String,Object>> plans(Client c,String path) throws Exception {return (List<Map<String,Object>>)c.get(path).data().get("entries");}
    String planId(Client c,String path,int index) throws Exception {return (String)plans(c,path).get(index).get("id");}
    @Test void cancellationDeadlineIsPairedUniqueVersionedAndPreservedForOlderClients() throws Exception {
        var owner=actor(null,null);
        String trip=trip(owner), path="/api/trips/"+trip+"/reservations";
        var body=Input.map("type","stay","title","숙소","cancelByLocal","2027-11-07T01:30");
        assertEquals(400,owner.write("POST",path,body).status());
        body.put("cancelByZone","America/New_York");
        assertEquals(400,owner.write("POST",path,body).status());
        body.put("cancelByLocal","2027-03-14T02:30");
        assertEquals(400,owner.write("POST",path,body).status());
        body.put("cancelByLocal","2027-03-14T03:30");
        String key=Sql.id();
        var saved=owner.write("POST",path,body,key);
        assertEquals(201,saved.status());
        assertEquals(saved.data(),owner.write("POST",path,body,key).data());
        String url=path+"/"+saved.id("reservation");
        var older=Input.map("title","이름 변경","type","stay","version",1);
        var updated=owner.write("PUT",url,older);
        assertEquals(200,updated.status());
        assertEquals("2027-03-14T03:30",updated.item("reservation").get("cancelByLocal"));
        assertEquals(409,owner.write("PUT",url,older).status());
        var clear=Input.map("title","이름 변경","type","stay","version",2,"cancelByLocal",null);
        assertEquals(400,owner.write("PUT",url,clear).status());
        clear.put("cancelByZone",null);
        assertEquals(403,actor("viewer",trip).write("PUT",url,clear).status());
        var cleared=owner.write("PUT",url,clear);
        assertEquals(200,cleared.status());
        assertNull(cleared.item("reservation").get("cancelByLocal"));
        assertNull(cleared.item("reservation").get("cancelByZone"));
        assertEquals(3,db.queryForObject("SELECT count(*) FROM trip_history WHERE reservation_id=?",Integer.class,saved.id("reservation")));
    }

    @Test void templatePreservesTasksAndChecksPrivateScopeEvenOnReplay() throws Exception {
        Client owner=actor(null,null);
        String tr=trip(owner),base="/api/trips/"+tr,path=base+"/task-templates";
        Client editor=actor("editor",tr),viewer=actor("viewer",tr),outsider=actor(null,null);
        var catalog=rows(owner.get(base+"/tasks").data(),"templates");
        assertEquals(List.of("domestic","abroad","business"),catalog.stream().map(t->t.get("id")).toList());
        var body=Input.map("template","domestic","names",List.of("충전기 챙기기","숙소 예약하기"),"scope","shared");
        assertEquals(403,viewer.write("POST",path,body).status());
        assertEquals(404,outsider.write("POST",path,body).status());
        var manual=owner.write("POST",base+"/tasks",Input.map("name","충전기 챙기기","status","done","assigneeId",owner.id));
        var saved=editor.write("POST",path,body);
        assertEquals(200,saved.status(),saved.data().toString());
        assertEquals(Map.of("created",1,"skipped",1),saved.data());
        assertEquals(manual.data(),owner.get(base+"/tasks/"+manual.id("task")).data());
        var personal=with(body,"scope","private","template","business");
        String key=Sql.id();
        var result=editor.write("POST",path,personal,key);
        assertEquals(Map.of("created",2,"skipped",0),result.data());
        assertEquals(result.data(),editor.write("POST",path,personal,key).data());
        assertEquals(409,editor.write("POST",path,body,key).status());
        assertEquals(2,rows(owner.get(base+"/tasks").data(),"tasks").size());
        assertEquals(result.data(),owner.write("POST",path,personal).data());
        var visible=rows(editor.get(base+"/tasks").data(),"tasks");
        assertEquals(4,visible.size());
        assertTrue(visible.stream().allMatch(t->t.get("dueDate")==null));
        db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,editor.id);
        assertEquals(403,editor.write("POST",path,personal,key).status());
    }

    @Test void templateValidatesWholeSelectionAndGuardsDeparture() throws Exception {
        Client owner=actor(null,null);
        String tr=trip(owner),base="/api/trips/"+tr,path=base+"/task-templates";
        String item="충전기 챙기기";
        var body=Input.map("template","abroad","names",List.of(item),"scope","shared","startDate","2028-03-01");
        assertEquals(409,owner.write("POST",path,body).status());
        assertEquals(200,owner.write("PUT",base,with(tripBody,"startDate","2028-03-01","endDate","2028-03-02","version",1)).status());
        assertEquals(409,owner.write("POST",path,with(body,"startDate","2028-03-02")).status());
        for (var invalid:List.of(with(body,"names",List.of()),with(body,"names",List.of(item,item)),
                with(body,"names",List.of(item,"출장 승인 받기")),with(body,"template","unknown"),
                with(body,"scope","other"),with(body,"assigneeId",owner.id))) {
            assertEquals(400,owner.write("POST",path,invalid).status());
        }
        assertTrue(rows(owner.get(base+"/tasks").data(),"tasks").isEmpty());
        assertEquals(200,owner.write("POST",path,body).status());
        var generated=rows(owner.get(base+"/tasks").data(),"tasks").getFirst();
        assertEquals("2028-02-29",generated.get("dueDate"));
        assertNull(generated.get("assigneeId"));
        assertEquals("todo",generated.get("status"));
        assertEquals(200,owner.write("DELETE",base+"/tasks/"+generated.get("id"),Map.of("version",1)).status());
        assertEquals(Map.of("created",1,"skipped",0),owner.write("POST",path,body).data());
    }

    @Test void overlappingTemplateSubmissionsSerializeAcrossTravelers() throws Exception {
        Client owner=actor(null,null);
        String tr=trip(owner),path="/api/trips/"+tr+"/task-templates";
        Client editor=actor("editor",tr);
        var body=Input.map("template","domestic","names",List.of("숙소 예약하기","충전기 챙기기"),"scope","shared");
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->owner.write("POST",path,body));
            var b=pool.submit(()->editor.write("POST",path,with(body,"template","business")));
            assertEquals(Set.of(Map.of("created",2,"skipped",0),Map.of("created",0,"skipped",2)),
                Set.of(a.get().data(),b.get().data()));
        }
        assertEquals(2,db.queryForObject("SELECT count(*) FROM tasks WHERE trip_id=?",Integer.class,tr));
    }

    @Test void deadlineCandidatesRespectTaskPrivacyStatusAndExactCancellationWindow() throws Exception {
        var owner=actor(null,null);
        String tr=trip(owner), base="/api/trips/"+tr;
        var viewer=actor("viewer",tr);
        String day=java.time.LocalDate.now(java.time.ZoneOffset.UTC).toString();
        for(String status:List.of("todo","progress","done","na")) {
            assertEquals(201,owner.write("POST",base+"/tasks",Map.of("name",status,"status",status,"dueDate",day)).status());
        }
        var personal=owner.write("POST",base+"/tasks",Map.of("name","혼자만","scope","private","dueDate",day));
        assertEquals(201,personal.status());
        var open=owner.get(base);
        assertEquals(3,((List<?>)open.item("reminders").get("taskDeadlines")).size());
        var shared=viewer.get(base);
        assertEquals(2,((List<?>)shared.item("reminders").get("taskDeadlines")).size());
        assertFalse(shared.data().toString().contains("혼자만"));
        assertFalse(shared.data().toString().contains(personal.id("task")));
        assertEquals(200,owner.write("DELETE",base+"/tasks/"+personal.id("task"),Map.of("version",1)).status());
        assertEquals(2,((List<?>)owner.get(base).item("reminders").get("taskDeadlines")).size());
        var reminders=new ScheduleReminders(db);
        var now=java.time.Instant.parse("2027-01-21T15:30:00Z");
        var body=Input.map("type","stay","title","숙소","cancelByLocal","2027-01-25T00:30","cancelByZone","Asia/Seoul");
        var saved=owner.write("POST",base+"/reservations",body);
        assertEquals(201,saved.status());
        var active=reminders.upcoming(tr,viewer.id,now);
        assertEquals(List.of(),active.get("items"));
        var deadline=(Map<?,?>)((List<?>)active.get("cancelDeadlines")).getFirst();
        assertEquals(now.plusSeconds(72*3600).toEpochMilli(),deadline.get("at"));
        assertEquals(List.of(),reminders.upcoming(tr,viewer.id,now.minusMillis(1)).get("cancelDeadlines"));
        assertEquals(List.of(),reminders.upcoming(tr,viewer.id,now.plusSeconds(72*3600)).get("cancelDeadlines"));
        body.put("bookingStatus","cancelled");
        body.put("version",1);
        assertEquals(200,owner.write("PUT",base+"/reservations/"+saved.id("reservation"),body).status());
        assertEquals(List.of(),reminders.upcoming(tr,viewer.id,now).get("cancelDeadlines"));
    }

    @Test void remindersUseOnlyUniqueInstantsAndRespectTheWindowAcrossTimeZones() throws Exception {
        assertNull(ScheduleReminders.resolve("2027-11-07T01:30","America/New_York"));
        assertNull(ScheduleReminders.resolve("2027-03-14T02:30","America/New_York"));
        assertNull(ScheduleReminders.resolve("2027-01-21T09:00","Unknown/City"));
        Client owner=actor(null,null);
        String tr=trip(owner), base="/api/trips/"+tr;
        var now=java.time.Instant.parse("2027-01-21T14:30:00Z");
        var reminders=new ScheduleReminders(db);
        var flight=Map.of("title","밤 비행기","type","flight","startLocal","2027-01-22T00:15",
            "startZone","asia/seoul","endLocal","2027-01-21T09:30","endZone","America/Los_Angeles");
        var booking=owner.write("POST",base+"/reservations",flight);
        assertEquals(201,booking.status());
        var entry=plan(1,"2027-01-21","공항 이동");
        entry.putAll(Map.of("localTime","23:45","zone","Asia/Seoul"));
        assertEquals(201,owner.write("POST",base+"/itinerary",entry).status());
        assertEquals(201,owner.write("POST",base+"/itinerary",plan(2,"2027-01-21","시간 미정")).status());
        var rows=(List<?>)reminders.upcoming(tr,owner.id,now).get("items");
        assertEquals(3,rows.size());
        assertEquals("공항 이동",((Map<?,?>)rows.get(0)).get("title"));
        assertEquals("start",((Map<?,?>)rows.get(1)).get("edge"));
        assertEquals("end",((Map<?,?>)rows.get(2)).get("edge"));
        assertEquals(2,((List<?>)reminders.upcoming(tr,owner.id,now.minusSeconds(1)).get("items")).size());
        assertEquals(1,((List<?>)reminders.upcoming(tr,owner.id,now.plusSeconds(45*60)).get("items")).size());
        db.update("UPDATE reservations SET booking_status='cancelled' WHERE trip_id=?",tr);
        assertEquals(1,((List<?>)reminders.upcoming(tr,owner.id,now).get("items")).size());
        assertEquals(200,owner.write("DELETE",base+"/itinerary/"+planId(owner,base+"/itinerary",0),Map.of("version",3)).status());
        assertEquals(List.of(),reminders.upcoming(tr,owner.id,now).get("items"));
    }

    @Test void tripRemindersAreMemberOnlyAndDoNotIncludePrivateBookingFieldsOrMarkHistoryRead() throws Exception {
        var owner=actor(null,null);
        String tr=trip(owner), base="/api/trips/"+tr;
        var viewer=actor("viewer",tr);
        var time=java.time.LocalDateTime.now(java.time.ZoneOffset.UTC).plusHours(1).withSecond(0).withNano(0);
        for(int i=0;i<6;i++) {
            var reservation=Map.of("type","stay","title","숙소"+i,"endZone","UTC","endLocal",time.plusMinutes(i).toString(),
                "confirmationNumber","PRIVATE_NUMBER","provider","PRIVATE_PROVIDER");
            assertEquals(201,owner.write("POST",base+"/reservations",reservation).status());
        }
        var result=viewer.get(base);
        assertEquals(200,result.status());
        var rows=(List<?>)result.item("reminders").get("items");
        assertEquals(5,rows.size());
        assertEquals("숙소0",((Map<?,?>)rows.getFirst()).get("title"));
        assertFalse(result.data().toString().contains("PRIVATE_"));
        assertEquals(6,viewer.get(base).item("trip").get("unreadCount"));
        assertEquals(404,actor(null,null).get(base).status());
        assertEquals(List.of(),owner.get("/api/trips/"+trip(owner)).item("reminders").get("items"));
        db.update("UPDATE memberships SET departed=true WHERE trip_id=? AND user_id=?",tr,viewer.id);
        assertEquals(404,viewer.get(base).status());
    }

    @Test void itineraryOrdersReturnVisitsAndMovesWithoutChangingTripDatesPlacesOrPreparation() throws Exception {
        Client c=actor(null,null);String tr=trip(c),base="/api/trips/"+tr,path=base+"/itinerary";
        assertEquals(true,c.get("/api/session").item("features").get("itinerary"));
        assertEquals(1,((Number)c.get(path).data().get("version")).intValue());assertTrue(plans(c,path).isEmpty());
        String place=c.write("POST",base+"/places",Map.of("name","가상 찻집")).id("place");
        Map<String,Object> a=plan(1,"2027-01-21","차 마시기");a.put("placeId",place);
        assertEquals(201,c.write("POST",path,a).status());String first=planId(c,path,0);
        a.put("version",2);assertEquals(201,c.write("POST",path,a).status());String second=planId(c,path,1);
        a.put("version",3);a.put("day","2027-01-22");assertEquals(201,c.write("POST",path,a).status());
        assertEquals(201,c.write("POST",path,plan(4,"2027-01-21","잠시 쉬기")).status());String rest=planId(c,path,2);
        assertEquals(200,c.write("PUT",path+"/order",Input.map("version",5,"day","2027-01-21","ids",List.of(rest,second,first))).status());
        assertEquals(List.of(rest,second,first),plans(c,path).stream().filter(r->r.get("day").equals("2027-01-21")).map(r->r.get("id")).toList());
        Map<String,Object> moved=plan(6,"2027-01-22","휴식 변경");moved.put("localTime","15:20");moved.put("zone","Asia/Seoul");moved.put("durationMinutes",30);
        assertEquals(200,c.write("PUT",path+"/"+rest,moved).status());
        assertEquals(List.of(second,first),plans(c,path).stream().filter(r->r.get("day").equals("2027-01-21")).map(r->r.get("id")).toList());
        assertEquals(1,((Number)plans(c,path).stream().filter(r->r.get("id").equals(rest)).findFirst().orElseThrow().get("position")).intValue());
        assertEquals(200,c.write("PUT",base,Input.map("name","새 날짜","destination","가상 도시","startDate","2028-02-01","endDate","2028-02-02","version",1)).status());
        assertEquals(4,plans(c,path).size());assertEquals(200,c.write("DELETE",path+"/"+first,Map.of("version",7)).status());
        assertEquals(3,plans(c,path).size());assertEquals(1,db.queryForObject("SELECT count(*) FROM places WHERE NOT deleted AND trip_id=?",Integer.class,tr));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM tasks WHERE trip_id=?",Integer.class,tr));
        assertEquals(List.of(0,1),plans(c,path).stream().filter(r->r.get("day").equals("2027-01-22")).map(r->((Number)r.get("position")).intValue()).toList());
    }
    @Test void itineraryValidatesStrictDatesZonesCivilTimeDurationAndCapacity() throws Exception {
        Client c=actor(null,null);String tr=trip(c),path="/api/trips/"+tr+"/itinerary";
        for(String day:List.of("2027-02-29","2027-1-01","0000-01-01","2027-01-01T00:00",""))assertEquals(400,c.write("POST",path,plan(1,day,"가상")).status());
        for(Map<String,Object> change:List.of(Input.map("localTime","09:00"),Input.map("zone","Asia/Seoul"),Input.map("localTime","24:00","zone","Asia/Seoul"),Input.map("localTime","09:00","zone","asia/seoul"),Input.map("localTime","09:00","zone","+09:00"),Input.map("localTime","02:30","zone","America/New_York","day","2027-03-14"),Input.map("durationMinutes",0),Input.map("durationMinutes",1441),Input.map("durationMinutes",1.1),Input.map("title"," "),Input.map("notes","금지"))) {
            Map<String,Object> body=plan(1,"2027-01-21","가상 일정");body.putAll(change);assertEquals(400,c.write("POST",path,body).status(),change.toString());
        }
        Map<String,Object> overlap=plan(1,"2027-11-07","겹치는 현지 시각");overlap.putAll(Input.map("localTime","01:30","zone","America/New_York","durationMinutes",1440));
        assertEquals(201,c.write("POST",path,overlap).status());
        db.update("INSERT INTO itinerary_entries(id,trip_id,creator_id,day,title,position,created_at) SELECT gen_random_uuid()::text,?,?,'2027-01-01','가상',n,0 FROM generate_series(0,298) n",tr,c.id);
        assertEquals(409,c.write("POST",path,plan(2,"2027-01-21","한도 초과")).status());
        assertEquals(300,plans(c,path).size());assertEquals(2,((Number)c.get(path).data().get("version")).intValue());
        List<String> all=new ArrayList<>(plans(c,path).stream().filter(r->r.get("day").equals("2027-01-01")).map(r->(String)r.get("id")).toList());Collections.reverse(all);
        assertEquals(200,c.write("PUT",path+"/order",Input.map("version",2,"day","2027-01-01","ids",all)).status());
        assertEquals(all,plans(c,path).stream().filter(r->r.get("day").equals("2027-01-01")).map(r->(String)r.get("id")).toList());
    }
    @Test void itineraryKeepsPlaceSnapshotAfterRenameDeletionAndNeverSilentlySubstitutes() throws Exception {
        Client c=actor(null,null);String tr=trip(c),base="/api/trips/"+tr,path=base+"/itinerary";
        String place=c.write("POST",base+"/places",Map.of("name","배치 당시 이름")).id("place");
        Map<String,Object> body=plan(1,"2027-01-21","내 일정 이름");body.put("placeId",place);assertEquals(201,c.write("POST",path,body).status());String id=planId(c,path,0);
        assertEquals(200,c.write("PUT",base+"/places/"+place,Map.of("name","바뀐 이름","version",1)).status());
        Map<String,Object> row=plans(c,path).getFirst();assertEquals("내 일정 이름",row.get("title"));assertEquals("배치 당시 이름",row.get("placeName"));assertEquals("바뀐 이름",row.get("currentPlaceName"));
        assertEquals(200,c.write("DELETE",base+"/places/"+place,Map.of("version",2)).status());
        assertEquals(true,plans(c,path).getFirst().get("placeDeleted"));body.put("version",2);body.put("day","2027-01-22");
        assertEquals(200,c.write("PUT",path+"/"+id,body).status());body.put("version",3);
        assertEquals(409,c.write("POST",path,body).status());assertEquals(1,plans(c,path).size());
        body.put("placeId",null);assertEquals(200,c.write("PUT",path+"/"+id,body).status());assertNull(plans(c,path).getFirst().get("placeId"));
    }
    @Test void itineraryReadsReservationEndpointsLiveIncludingCancellationAndMissingTimes() throws Exception {
        Client c=actor(null,null);String tr=trip(c),base="/api/trips/"+tr,path=base+"/itinerary";
        Map<String,Object> body=Input.map("title","가상 자정 항공","type","flight","bookingStatus","confirmed","startLocal","2027-01-21T23:30","startZone","Asia/Seoul","endLocal","2027-01-22T02:00","endZone","Asia/Taipei");
        String id=c.write("POST",base+"/reservations",body).id("reservation");
        @SuppressWarnings("unchecked") List<Map<String,Object>> fixed=(List<Map<String,Object>>)c.get(path).data().get("reservations");
        assertEquals(id,fixed.getFirst().get("id"));assertEquals("2027-01-22T02:00",fixed.getFirst().get("endLocal"));assertEquals("Asia/Taipei",fixed.getFirst().get("endZone"));
        body.putAll(Input.map("version",1,"bookingStatus","cancelled","startLocal","2027-01-23T09:00"));assertEquals(200,c.write("PUT",base+"/reservations/"+id,body).status());
        Map<?,?> updated=((List<Map<?,?>>)c.get(path).data().get("reservations")).getFirst();assertEquals("cancelled",updated.get("bookingStatus"));assertEquals("2027-01-23T09:00",updated.get("startLocal"));
        String untimed=reservation(c,tr);assertEquals(2,((List<?>)c.get(path).data().get("reservations")).size());
        assertEquals(201,c.write("POST",path,plan(1,"2027-01-21","独立")).status());assertTrue(plans(c,path).stream().noneMatch(r->r.containsKey("reservationId")));
        assertNull(c.get(base+"/reservations/"+untimed).item("reservation").get("startLocal"));assertEquals("cancelled",c.get(base+"/reservations/"+id).item("reservation").get("bookingStatus"));
    }
    @Test void itineraryRejectsCurrentViewerNonMembersCrossTripReferencesCsrfAndOriginOnReplay() throws Exception {
        Client c=actor(null,null);String tr=trip(c),path="/api/trips/"+tr+"/itinerary";Client editor=actor("editor",tr),viewer=actor("viewer",tr),outside=actor(null,null);
        String other=trip(outside),foreignPlace=outside.write("POST","/api/trips/"+other+"/places",Map.of("name","다른 여행")).id("place");
        assertEquals(200,viewer.get(path).status());assertEquals(404,outside.get(path).status());assertEquals(403,viewer.write("POST",path,plan(1,"2027-01-21","권한 없음")).status());
        Map<String,Object> cross=plan(1,"2027-01-21","다른 여행 장소");cross.put("placeId",foreignPlace);assertEquals(404,c.write("POST",path,cross).status());
        assertEquals(403,c.call("POST",path,plan(1,"2027-01-21","가상"),Sql.id(),Map.of("Origin","https://invalid.example")).status());
        assertEquals(403,c.call("POST",path,plan(1,"2027-01-21","가상"),Sql.id(),Map.of("X-CSRF-Token","wrong")).status());
        String key=Sql.id();Map<String,Object> body=plan(1,"2027-01-21","편집자 일정");assertEquals(201,editor.write("POST",path,body,key).status());String id=planId(c,path,0);
        assertEquals(404,outside.write("PUT","/api/trips/"+other+"/itinerary/"+id,plan(1,"2027-01-21","다른 여행")).status());
        assertEquals(404,outside.write("PUT","/api/trips/"+other+"/itinerary/order",Input.map("version",1,"day","2027-01-21","ids",List.of(id))).status());
        db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,editor.id);assertEquals(403,editor.write("POST",path,body,key).status());
        db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",tr,editor.id);assertEquals(404,editor.write("POST",path,body,key).status());
        assertEquals(1,plans(c,path).size());assertEquals(2,((Number)c.get(path).data().get("version")).intValue());
    }
    @Test void itineraryConcurrentEditsMovesAndReordersUseOneAtomicRevision() throws Exception {
        Client c=actor(null,null);String tr=trip(c),path="/api/trips/"+tr+"/itinerary";Client editor=actor("editor",tr);
        assertEquals(201,c.write("POST",path,plan(1,"2027-01-21","첫째")).status());String first=planId(c,path,0);
        assertEquals(201,c.write("POST",path,plan(2,"2027-01-21","둘째")).status());String second=planId(c,path,1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            CountDownLatch start=new CountDownLatch(1);
            Future<Result> move=pool.submit(()->{start.await();return c.write("PUT",path+"/"+first,plan(3,"2027-01-22","이동"));});
            Future<Result> reorder=pool.submit(()->{start.await();return editor.write("PUT",path+"/order",Input.map("version",3,"day","2027-01-21","ids",List.of(second,first)));});start.countDown();
            assertEquals(List.of(200,409),java.util.stream.Stream.of(move.get().status(),reorder.get().status()).sorted().toList());
        }
        assertEquals(2,plans(c,path).size());assertEquals(4,((Number)c.get(path).data().get("version")).intValue());
        assertEquals(409,c.write("PUT",path+"/order",Input.map("version",4,"day","2027-01-21","ids",List.of(first,first))).status());
        assertEquals(409,c.write("DELETE",path+"/"+first,Map.of("version",3)).status());
        assertEquals(200,c.write("PUT",path+"/"+first,plan(4,"2027-01-23","명시적으로 최신 기준 저장")).status());
        assertEquals(0,((Number)plans(c,path).stream().filter(r->r.get("id").equals(first)).findFirst().orElseThrow().get("position")).intValue());
    }
    @Test void itinerarySameKeyConcurrentRetryLostCommitAckAndCollisionNeverDuplicate() throws Exception {
        Client c=actor(null,null);String path="/api/trips/"+trip(c)+"/itinerary",key=Sql.id();Map<String,Object> body=plan(1,"2027-01-21","응답 유실");
        CommitFaults.acknowledgementLost.set(true);assertEquals(500,c.write("POST",path,body,key).status());
        assertEquals(1,plans(c,path).size());Result replay=c.write("POST",path,body,key);assertEquals(201,replay.status());assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElseThrow());
        body.put("title","다른 입력");assertEquals(409,c.write("POST",path,body,key).status());
        String id=planId(c,path,0),editKey=Sql.id();Map<String,Object> edit=plan(2,"2027-01-22","이동 재시도");
        CommitFaults.acknowledgementLost.set(true);assertEquals(500,c.write("PUT",path+"/"+id,edit,editKey).status());assertEquals(200,c.write("PUT",path+"/"+id,edit,editKey).status());
        String orderKey=Sql.id();Map<String,Object> order=Input.map("version",3,"day","2027-01-22","ids",List.of(id));
        CommitFaults.acknowledgementLost.set(true);assertEquals(500,c.write("PUT",path+"/order",order,orderKey).status());assertEquals(200,c.write("PUT",path+"/order",order,orderKey).status());
        String deleteKey=Sql.id();CommitFaults.acknowledgementLost.set(true);assertEquals(500,c.write("DELETE",path+"/"+id,Map.of("version",4),deleteKey).status());assertEquals(200,c.write("DELETE",path+"/"+id,Map.of("version",4),deleteKey).status());
        assertTrue(plans(c,path).isEmpty());assertEquals(5,((Number)c.get(path).data().get("version")).intValue());
        Map<String,Object> parallel=plan(5,"2027-01-24","동일 키 동시 요청");String parallelKey=Sql.id();
        try(var pool=Executors.newFixedThreadPool(2)) {
            CountDownLatch start=new CountDownLatch(1);List<Future<Result>> results=new ArrayList<>();
            for(int i=0;i<2;i++)results.add(pool.submit(()->{start.await();return c.write("POST",path,parallel,parallelKey);}));start.countDown();
            for(Future<Result> f:results)assertEquals(201,f.get().status());
        }
        assertEquals(1,plans(c,path).size());assertEquals(6,((Number)c.get(path).data().get("version")).intValue());
    }
    @Test void itineraryRechecksRoleAfterBoundedBodyAndV2UpgradePreservesRows() throws Exception {
        Client c=actor(null,null);String tr=trip(c),path="/api/trips/"+tr+"/itinerary";Client editor=actor("editor",tr);
        byte[] body=MutationService.json(plan(1,"2027-01-21","전송 중 권한 변경")).getBytes(StandardCharsets.UTF_8);CountDownLatch reading=new CountDownLatch(1);
        storage.hook=p->{if(p.equals("jsonInput"))reading.countDown();};
        try(Socket held=heldJson(editor,path,body.length,Sql.id())) {
            StorageRecoveryTest.await(reading);db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,editor.id);
            held.getOutputStream().write(body);held.getOutputStream().flush();assertTrue(new String(held.getInputStream().readAllBytes(),StandardCharsets.UTF_8).startsWith("HTTP/1.1 403"));
        } finally {storage.hook=p->{};}
        assertTrue(plans(c,path).isEmpty());
        String schema="itinerary_upgrade_"+Sql.id().replace("-","");
        try {
            var source=db.getDataSource();var config=org.flywaydb.core.Flyway.configure().dataSource(source).schemas(schema).defaultSchema(schema).locations("classpath:db/migration");config.target("2").load().migrate();
            db.update("INSERT INTO "+schema+".users VALUES('synthetic','synthetic','가상','dummy')");
            db.update("INSERT INTO "+schema+".trips(id,name,destination,created_at) VALUES('trip','가상','가상',0)");
            db.update("INSERT INTO "+schema+".places(id,trip_id,creator_id,name,created_at) VALUES('place','trip','synthetic','보존 장소',0)");
            config.target("latest").load().migrate();
            assertEquals("보존 장소",db.queryForObject("SELECT name FROM "+schema+".places",String.class));assertEquals(1L,db.queryForObject("SELECT version FROM "+schema+".itinerary_versions WHERE trip_id='trip'",Long.class));
            assertEquals(0,db.queryForObject("SELECT count(*) FROM "+schema+".itinerary_entries",Integer.class));
            assertEquals(3,db.queryForObject("SELECT count(*) FROM "+schema+".flyway_schema_history WHERE success AND version IN ('1','2','3')",Integer.class));
        } finally {db.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");}
    }
    @Test void pngDeclaredBudgetAndCompleteRowsAreRequiredAtProtectedUpload() throws Exception {
        Client c=actor(null,null);String tr=trip(c),path=path(tr,reservation(c,tr));
        for(byte[] bytes:List.of(overflowPng(),png(10_000,10_000,16,6,0,new byte[1]),png(0xffffffffL,0xffffffffL,16,6,1,new byte[1]),
                png(2,2,8,0,0,new byte[5]),png(1,2,8,0,1,new byte[2]))) {
            assertTrue(bytes.length<200);assertEquals(415,c.upload(path,bytes,Sql.id(),"image/png","synthetic.png").status());
        }
        assertEquals(0,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
        for(byte[] bytes:List.of(png(2,2,8,0,0,new byte[6]),png(1,2,8,0,1,new byte[4])))assertEquals(201,c.upload(path,bytes,Sql.id(),"image/png","control.png").status());
    }
    static byte[] overflowPng() throws IOException {
        // A tiny compressed stream must never satisfy a declared pass whose byte count exceeds long.
        return png(1_073_753_409L,2_147_460_478L,16,6,0,new byte[64_878]);
    }
    static byte[] png(long width,long height,int depth,int color,int interlace,byte[] decoded) throws IOException {
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(bytes);
        out.write(HexFormat.of().parseHex("89504e470d0a1a0a"));ByteArrayOutputStream header=new ByteArrayOutputStream();DataOutputStream h=new DataOutputStream(header);
        h.writeInt((int)width);h.writeInt((int)height);h.write(new byte[]{(byte)depth,(byte)color,0,0,(byte)interlace});pngChunk(out,"IHDR",header.toByteArray());
        if(color==3)pngChunk(out,"PLTE",new byte[]{0,0,0});
        ByteArrayOutputStream compressed=new ByteArrayOutputStream();try(var deflate=new java.util.zip.DeflaterOutputStream(compressed)){deflate.write(decoded);}
        pngChunk(out,"IDAT",compressed.toByteArray());pngChunk(out,"IEND",new byte[0]);return bytes.toByteArray();
    }
    static void pngChunk(DataOutputStream out,String type,byte[] bytes) throws IOException {
        byte[] name=type.getBytes(StandardCharsets.US_ASCII);out.writeInt(bytes.length);out.write(name);out.write(bytes);
        java.util.zip.CRC32 crc=new java.util.zip.CRC32();crc.update(name);crc.update(bytes);out.writeInt((int)crc.getValue());
    }
    Socket heldJson(Client c,String path,int size,String key) throws Exception {
        Socket socket=new Socket("127.0.0.1",port);socket.setSoTimeout(5000);
        String headers="POST "+path+" HTTP/1.1\r\nHost: 127.0.0.1:"+port+"\r\nOrigin: "+origin()+"\r\nCookie: "+c.cookie+"\r\nX-CSRF-Token: "+c.csrf+"\r\nIdempotency-Key: "+key+"\r\nContent-Type: application/json\r\nContent-Length: "+size+"\r\nConnection: close\r\n\r\n";
        socket.getOutputStream().write(headers.getBytes(StandardCharsets.US_ASCII));socket.getOutputStream().flush();return socket;
    }
    @Test void jsonEmptyMalformedChunkedSizeAbortAndOneAdmission() throws Exception {
        Client c=actor(null,null);WebConfiguration.Admission filter=(WebConfiguration.Admission)admission.getFilter();
        for(String raw:List.of("","{","{} {}")) {
            Result invalid=c.call("POST","/api/trips",raw.getBytes(StandardCharsets.UTF_8),Sql.id(),Map.of("Content-Type","application/json"));
            assertEquals(400,invalid.status());assertEquals("INVALID_JSON",invalid.item("error").get("code"));
        }
        Result wrongType=c.call("POST","/api/trips",tripBody,Sql.id(),Map.of("Content-Type","text/plain"));
        assertEquals(415,wrongType.status());assertEquals("JSON_REQUIRED",wrongType.item("error").get("code"));
        byte[] oversized=new byte[16385];Arrays.fill(oversized,(byte)' ');
        Result knownSize=c.call("POST","/api/trips",oversized,Sql.id(),Map.of("Content-Type","application/json"));
        assertEquals(413,knownSize.status());assertEquals("BODY_TOO_LARGE",knownSize.item("error").get("code"));
        HttpRequest request=HttpRequest.newBuilder(URI.create(origin()+"/api/trips")).header("Origin",origin()).header("Cookie",c.cookie).header("X-CSRF-Token",c.csrf).header("Idempotency-Key",Sql.id()).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofInputStream(()->new ByteArrayInputStream(oversized))).build();
        assertEquals(413,c.http.send(request,HttpResponse.BodyHandlers.discarding()).statusCode());
        CountDownLatch reading=new CountDownLatch(1);storage.hook=p->{if(p.equals("jsonInput"))reading.countDown();};
        try(Socket aborted=heldJson(c,"/api/trips",100,Sql.id())) {aborted.getOutputStream().write('{');aborted.getOutputStream().flush();StorageRecoveryTest.await(reading);}
        assertEquals(0,db.queryForObject("SELECT count(*) FROM trips",Integer.class));
        int before; synchronized(filter.limiter){before=filter.limiter.counters.get("actor:"+c.id).count();}
        assertEquals(201,c.write("POST","/api/trips",tripBody).status());
        synchronized(filter.limiter){assertEquals(before+1,filter.limiter.counters.get("actor:"+c.id).count());}
    }
    @Test void absoluteJsonDeadlineDiscardsLateInputAndNeverMutates() throws Exception {
        Client c=actor(null,null);WebConfiguration.Admission filter=(WebConfiguration.Admission)admission.getFilter();filter.requestBudgetNanos=TimeUnit.MILLISECONDS.toNanos(250);
        CountDownLatch reading=new CountDownLatch(1);storage.hook=p->{if(p.equals("jsonInput"))reading.countDown();};String key=Sql.id();
        try(Socket socket=heldJson(c,"/api/trips",200,key)) {
            long before=System.nanoTime();socket.getOutputStream().write('{');socket.getOutputStream().flush();StorageRecoveryTest.await(reading);
            String response=new String(socket.getInputStream().readAllBytes(),StandardCharsets.UTF_8);
            assertTrue(response.startsWith("HTTP/1.1 408"),response);assertTrue(response.contains("REQUEST_TIMEOUT"));assertTrue(System.nanoTime()-before<TimeUnit.SECONDS.toNanos(4));
            try {socket.getOutputStream().write(MutationService.json(tripBody).getBytes(StandardCharsets.UTF_8));socket.getOutputStream().flush();}catch(IOException closed) { }
        } finally {filter.requestBudgetNanos=WebConfiguration.RequestBudget.DEFAULT_NANOS;}
        assertEquals(0,db.queryForObject("SELECT count(*) FROM trips",Integer.class));assertEquals(0,db.queryForObject("SELECT count(*) FROM idempotency WHERE key=?",Integer.class,key));assertEquals(200,c.get("/api/trips").status());
    }
    @Test void expiredBudgetRollsBackBeforeCommitIncludingAuthenticationTransactions() throws Exception {
        Client c=actor(null,null);WebConfiguration.RequestBudget budget=new WebConfiguration.RequestBudget(TimeUnit.SECONDS.toNanos(5));
        WebConfiguration.RequestBudget.current.set(budget);
        try {
            assertThrows(DomainFailure.class,()->auth.transactions.execute(status->{db.update("INSERT INTO trips(id,name,destination,created_at) VALUES(?,?,?,?)",Sql.id(),"synthetic","synthetic",System.currentTimeMillis());budget.aborted=true;return null;}));
        } finally {WebConfiguration.RequestBudget.current.remove();}
        assertEquals(0,db.queryForObject("SELECT count(*) FROM trips",Integer.class));
    }
    String trip(Client c) throws Exception {Result r=c.write("POST","/api/trips",tripBody);assertEquals(201,r.status(),r.data().toString());return r.id("trip");}
    String reservation(Client c,String trip) throws Exception {Result r=c.write("POST","/api/trips/"+trip+"/reservations",Map.of("title","가상 예약","type","stay"));assertEquals(201,r.status(),r.data().toString());return r.id("reservation");}
    String path(String trip,String reservation) {return "/api/trips/"+trip+"/reservations/"+reservation+"/attachments";}
    static Map<String,Object> with(Map<String,Object> source,Object... pairs) {Map<String,Object> m=new LinkedHashMap<>(source);m.putAll(Input.map(pairs));return m;}

    @Test void placesAreSharedUndatedManualInputsWithCreatorAndStrictBounds() throws Exception {
        Client admin=actor(null,null);String tr=trip(admin),base="/api/trips/"+tr+"/places";Client editor=actor("editor",tr),viewer=actor("viewer",tr),outsider=actor(null,null);
        assertEquals(true,admin.get("/api/session").item("features").get("places"));
        assertNull(admin.get("/api/trips/"+tr).item("trip").get("startDate"));
        assertEquals(List.of(),viewer.get(base).data().get("places"));
        Result saved=editor.write("POST",base,Input.map("name","　가상 찻집 ","address","  가상로 1  "));
        assertEquals(201,saved.status());Map<String,Object> place=saved.item("place");String id=saved.id("place");
        assertEquals("가상 찻집",place.get("name"));assertEquals("가상로 1",place.get("address"));assertEquals("other",place.get("category"));
        assertEquals(editor.id,place.get("creatorId"));assertEquals(editor.id,place.get("creatorName"));
        assertFalse(place.containsKey("deleted"));assertFalse(place.containsKey("visited"));
        Result editedByOther=admin.write("PUT",base+"/"+id,Map.of("name","다른 참여자 수정","category","food","version",1));
        assertEquals(200,editedByOther.status());assertEquals(editor.id,editedByOther.item("place").get("creatorId"));assertNull(editedByOther.item("place").get("address"));
        assertEquals(200,viewer.get(base+"/"+id).status());
        assertEquals(403,viewer.write("POST",base,Map.of("name","가상")).status());
        assertEquals(403,viewer.write("PUT",base+"/"+id,Map.of("name","가상","version",1)).status());
        assertEquals(403,viewer.write("DELETE",base+"/"+id,Map.of("version",1)).status());
        for(String path:List.of(base,base+"/"+id))assertEquals(404,outsider.get(path).status());
        assertEquals(404,outsider.write("POST",base,Map.of("name","가상")).status());
        String other=trip(outsider),foreign="/api/trips/"+other+"/places/"+id;
        assertEquals(404,outsider.get(foreign).status());assertEquals(404,outsider.write("PUT",foreign,Map.of("name","가상","version",1)).status());assertEquals(404,outsider.write("DELETE",foreign,Map.of("version",1)).status());
        for(String category:PlaceService.CATEGORIES)assertEquals(201,admin.write("POST",base,Map.of("name","가".repeat(100),"address","나".repeat(200),"category",category)).status());
        Result blank=admin.write("POST",base,Map.of("name","가상","address","　 "));assertEquals(201,blank.status());assertNull(blank.item("place").get("address"));
        for(Map<String,Object> invalid:List.of(Input.map("name",null),Map.<String,Object>of("name"," "),Map.<String,Object>of("name",12),Map.<String,Object>of("name","x".repeat(101)),Map.<String,Object>of("name","a\nb"),Map.<String,Object>of("name","a","address","x".repeat(201)),Map.<String,Object>of("name","a","address",false),Map.<String,Object>of("name","a","address","x\u0000"),Map.<String,Object>of("name","a","category","unknown"),Input.map("name","a","category",null),Map.<String,Object>of("name","a","creatorId",admin.id),Map.<String,Object>of("name","a","notes","x"),Map.<String,Object>of("name","a","visited",true))) {
            assertEquals(400,admin.write("POST",base,invalid).status(),invalid.keySet().toString());
        }
        assertEquals(0,db.queryForObject("SELECT count(*) FROM reservations",Integer.class));assertEquals(0,db.queryForObject("SELECT count(*) FROM tasks",Integer.class));
    }

    @Test void placeKeyCollisionsConcurrentCreateCasAndDeleteReplays() throws Exception {
        Client admin=actor(null,null);String tr=trip(admin),base="/api/trips/"+tr+"/places",key=Sql.id();Map<String,Object> body=Map.of("name","가상 장소");
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<Result> first=pool.submit(()->admin.write("POST",base,body,key)),second=pool.submit(()->admin.write("POST",base,body,key));
            Result a=first.get(),b=second.get();assertEquals(201,a.status());assertEquals(201,b.status());assertEquals(a.id("place"),b.id("place"));assertTrue(a.headers().firstValue("Idempotency-Replayed").isPresent()||b.headers().firstValue("Idempotency-Replayed").isPresent());
            String id=a.id("place"),path=base+"/"+id;
            assertEquals("IDEMPOTENCY_CONFLICT",admin.write("POST",base,Map.of("name","different"),key).item("error").get("code"));
            assertEquals(409,admin.write("POST",base,with(body,"category","other"),key).status());
            assertEquals(409,admin.write("POST","/api/trips/"+trip(admin)+"/places",body,key).status());
            Future<Result> u1=pool.submit(()->admin.write("PUT",path,Map.of("name","first","version",1))),u2=pool.submit(()->admin.write("PUT",path,Map.of("name","second","version",1)));
            assertEquals(List.of(200,409),java.util.stream.Stream.of(u1.get().status(),u2.get().status()).sorted().toList());
            Result current=admin.get(path);assertEquals(2,((Number)current.item("place").get("version")).intValue());assertEquals(admin.id,current.item("place").get("creatorId"));
            assertEquals(409,admin.write("DELETE",path,Map.of("version",1)).status());
            String deletedKey=Sql.id();Result deleted=admin.write("DELETE",path,Map.of("version",2),deletedKey);assertEquals(200,deleted.status());
            assertEquals(200,admin.write("DELETE",path,Map.of("version",2),deletedKey).status());
            assertEquals(404,admin.get(path).status());assertEquals(List.of(),admin.get(base).data().get("places"));
            assertEquals(404,admin.write("POST",base,body,key).status());
            assertEquals(409,admin.write("DELETE",path,Map.of("version",2)).status());
            assertEquals(1,db.queryForObject("SELECT count(*) FROM places WHERE deleted",Integer.class));
        }
    }

    @Test void placeReplaysRecheckCurrentMembershipRoleAndSessionIncludingDeletes() throws Exception {
        Client admin=actor(null,null);String tr=trip(admin),base="/api/trips/"+tr+"/places";
        for(String method:List.of("POST","PUT","DELETE")) {
            Client editor=actor("editor",tr);String key=Sql.id(),path=base;Map<String,Object> body=Map.of("name","가상 장소");
            if(!method.equals("POST")) {String id=admin.write("POST",base,body).id("place");path+="/"+id;body=method.equals("PUT")?Map.of("name","변경","version",1):Map.of("version",1);}
            Result saved=editor.write(method,path,body,key);assertEquals(method.equals("POST")?201:200,saved.status());
            db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,editor.id);assertEquals(403,editor.write(method,path,body,key).status());
            db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",tr,editor.id);assertEquals(404,editor.write(method,path,body,key).status());
            db.update("INSERT INTO memberships(trip_id,user_id,role) VALUES(?,?,'editor')",tr,editor.id);assertEquals(saved.status(),editor.write(method,path,body,key).status());
            db.update("DELETE FROM sessions WHERE user_id=?",editor.id);assertEquals(401,editor.write(method,path,body,key).status());
        }
    }

    @Test void placeCommitAcknowledgementLossReplaysCommittedCreateUpdateAndDelete() throws Exception {
        Client admin=actor(null,null);String tr=trip(admin),base="/api/trips/"+tr+"/places",key=Sql.id();Map<String,Object> body=Map.of("name","가상 장소");
        CommitFaults.acknowledgementLost.set(true);assertEquals(500,admin.write("POST",base,body,key).status());
        Result replay=admin.write("POST",base,body,key);assertEquals(201,replay.status());assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElse(""));
        assertEquals(1,db.queryForObject("SELECT count(*) FROM places",Integer.class));String path=base+"/"+replay.id("place");
        String editKey=Sql.id();Map<String,Object> edited=Map.of("name","가상 수정","category","cafe","address","가상로 2","version",1);
        CommitFaults.acknowledgementLost.set(true);assertEquals(500,admin.write("PUT",path,edited,editKey).status());assertEquals(200,admin.write("PUT",path,edited,editKey).status());
        assertEquals(2,((Number)admin.get(path).item("place").get("version")).intValue());
        String deleteKey=Sql.id();CommitFaults.acknowledgementLost.set(true);assertEquals(500,admin.write("DELETE",path,Map.of("version",2),deleteKey).status());assertEquals(200,admin.write("DELETE",path,Map.of("version",2),deleteKey).status());assertEquals(404,admin.get(path).status());
    }

    @Test void placeMutationChecksAccessAgainAfterBoundedInput() throws Exception {
        Client admin=actor(null,null);String tr=trip(admin),base="/api/trips/"+tr+"/places";Client editor=actor("editor",tr);
        byte[] bytes=MutationService.json(Map.of("name","가상 장소")).getBytes(StandardCharsets.UTF_8);CountDownLatch reading=new CountDownLatch(1);storage.hook=p->{if(p.equals("jsonInput"))reading.countDown();};
        try(Socket socket=heldJson(editor,base,bytes.length,Sql.id())) {
            socket.getOutputStream().write(bytes,0,1);socket.getOutputStream().flush();StorageRecoveryTest.await(reading);
            db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",tr,editor.id);
            socket.getOutputStream().write(bytes,1,bytes.length-1);socket.getOutputStream().flush();assertTrue(new String(socket.getInputStream().readAllBytes(),StandardCharsets.UTF_8).startsWith("HTTP/1.1 404"));
        }
        assertEquals(0,db.queryForObject("SELECT count(*) FROM places",Integer.class));
    }

    @Test void placeSecurityBudgetAndInvalidVersionsDoNotMutate() throws Exception {
        Client admin=actor(null,null);String base="/api/trips/"+trip(admin)+"/places";Map<String,Object> body=Map.of("name","가상 장소");
        for(Map<String,String> h:List.of(Map.of("Origin","http://foreign.invalid"),Map.of("X-CSRF-Token","bad"),Map.of("Sec-Fetch-Site","cross-site")))assertEquals(403,admin.call("POST",base,body,Sql.id(),h).status());
        assertEquals(400,admin.call("POST",base,body,null,Map.of()).status());assertEquals(413,admin.write("POST",base,Map.of("name","x".repeat(17000))).status());
        String path=base+"/"+admin.write("POST",base,body).id("place");
        for(Object version:List.of(0,1.5,"1",9007199254740992L)) {
            assertEquals(400,admin.write("PUT",path,Map.of("name","changed","version",version)).status());assertEquals(400,admin.write("DELETE",path,Map.of("version",version)).status());
        }
        assertEquals(400,admin.write("DELETE",path,Map.of("version",1,"unknown",true)).status());
        WebConfiguration.Admission filter=(WebConfiguration.Admission)admission.getFilter();filter.requestBudgetNanos=TimeUnit.MILLISECONDS.toNanos(250);
        try(Socket socket=heldJson(admin,base,100,Sql.id())) {socket.getOutputStream().write('{');socket.getOutputStream().flush();assertTrue(new String(socket.getInputStream().readAllBytes(),StandardCharsets.UTF_8).contains("REQUEST_TIMEOUT"));}
        finally {filter.requestBudgetNanos=WebConfiguration.RequestBudget.DEFAULT_NANOS;}
        assertEquals(1,db.queryForObject("SELECT count(*) FROM places",Integer.class));
    }

    @Test void forwardV2MigrationPreservesExistingV1Rows() {
        String schema="places_upgrade_"+Sql.id().replace("-","");
        var source=(javax.sql.DataSource)db.getDataSource();
        try {
            var config=org.flywaydb.core.Flyway.configure().dataSource(source).schemas(schema).defaultSchema(schema).locations("classpath:db/migration");
            config.target("1").load().migrate();
            db.update("INSERT INTO "+schema+".users VALUES('synthetic','synthetic','가상 계정','synthetic')");
            db.update("INSERT INTO "+schema+".trips(id,name,destination,created_at) VALUES('synthetic','날짜 미정','가상 도시',1)");
            config.target("latest").load().migrate();
            assertEquals("날짜 미정",db.queryForObject("SELECT name FROM "+schema+".trips",String.class));
            assertEquals(0,db.queryForObject("SELECT count(*) FROM "+schema+".places",Integer.class));
            assertEquals(2,db.queryForObject("SELECT count(*) FROM "+schema+".flyway_schema_history WHERE success AND version IN ('1','2')",Integer.class));
        } finally {db.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");}
    }

    @Test void realAuthenticationRotationUnicodeAndBoundaries() throws Exception {
        Client c=new Client();assertEquals(401,c.get("/api/trips").status());assertEquals(200,c.get("/api/session").status());String old=c.cookie;
        String password="가상🔒"+"x".repeat(12)+"\ud800";
        assertEquals(201,c.write("POST","/api/register",Map.of("username","UnicodeUser","displayName","가상 계정","password",password)).status());assertNotEquals(old,c.cookie);
        String active=c.cookie;assertEquals(200,c.write("POST","/api/logout",Map.of()).status());
        assertEquals(401,c.call("GET","/api/trips",null,null,Map.of("Cookie",active)).status());
        c.get("/api/session");assertEquals(401,c.write("POST","/api/login",Map.of("username","unicodeuser","password","incorrect-value")).status());
        assertEquals(200,c.write("POST","/api/login",Map.of("username","unicodeuser","password",password)).status());
        for(Map<String,String> h:List.of(Map.of("Origin","http://foreign.invalid"),Map.of("X-CSRF-Token","bad"),Map.of("Sec-Fetch-Site","cross-site")))assertEquals(403,c.call("POST","/api/trips",tripBody,Sql.id(),h).status());
        assertEquals(413,c.write("POST","/api/trips",with(tripBody,"name","x".repeat(17000))).status());
        assertEquals(415,c.call("POST","/api/trips",tripBody,Sql.id(),Map.of("Content-Type","text/plain")).status());
        assertEquals(400,c.write("POST","/api/trips",with(tripBody,"creatorId","foreign")).status());
        assertEquals(400,c.write("POST","/api/trips",with(tripBody,"startDate","2027-02-29","endDate","2027-03-01")).status());
        assertEquals(200,c.get("/").status());for(String p:List.of("/server/api.mjs","/.local/yeomoa.sqlite","/AGENTS.md","/preview/app.html"))assertEquals(404,c.get(p).status());
        db.update("UPDATE sessions SET expires_at=0");assertEquals(401,c.get("/api/trips").status());
    }
    @Test void permissionsPrivateCreatorOptionalAssigneeAndProgress() throws Exception {
        Client a=actor(null,null);String tr=trip(a);Client b=actor("editor",tr),v=actor("viewer",tr),outsider=actor(null,null);String base="/api/trips/"+tr+"/tasks";
        assertEquals(404,outsider.get(base).status());assertEquals(403,v.write("POST",base,taskBody).status());
        Result privateTask=a.write("POST",base,with(taskBody,"scope","private","assigneeId",b.id));assertEquals(201,privateTask.status());String id=privateTask.id("task");
        assertEquals(404,b.get(base+"/"+id).status());assertEquals(404,b.write("DELETE",base+"/"+id,Map.of("version",1)).status());
        assertEquals(0,((List<?>)b.get(base).data().get("tasks")).size());
        Result shared=a.write("POST",base,taskBody);assertNull(shared.item("task").get("assigneeId"));
        assertEquals(403,b.write("PUT",base+"/"+shared.id("task"),with(taskBody,"scope","private","version",1)).status());
        assertEquals(400,a.write("POST",base,with(taskBody,"assigneeId",outsider.id)).status());
        for(String status:List.of("na","done","progress"))assertEquals(201,a.write("POST",base,with(taskBody,"status",status)).status());
        assertEquals(25,((Number)a.get(base).item("completion").get("percent")).intValue());
    }
    @Test void persistentReceiptsRawOmissionsCasAndCurrentRole() throws Exception {
        Client a=actor(null,null);String key=Sql.id();
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<Result> one=pool.submit(()->a.write("POST","/api/trips",tripBody,key)),two=pool.submit(()->a.write("POST","/api/trips",tripBody,key));
            Result r1=one.get(),r2=two.get();assertEquals(201,r1.status());assertEquals(r1.id("trip"),r2.id("trip"));
            String tr=r1.id("trip"),base="/api/trips/"+tr;
            Future<Result> u1=pool.submit(()->a.write("PUT",base,with(tripBody,"name","first","version",1))),u2=pool.submit(()->a.write("PUT",base,with(tripBody,"name","second","version",1)));
            assertEquals(List.of(200,409),java.util.stream.Stream.of(u1.get().status(),u2.get().status()).sorted().toList());
            assertEquals(409,a.write("POST","/api/trips",Map.of("name","가상 여행","destination","가상 도시"),key).status());
            Client b=actor("editor",tr);String taskKey=Sql.id();Result made=b.write("POST",base+"/tasks",taskBody,taskKey);assertEquals(201,made.status());
            db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,b.id);assertEquals(403,b.write("POST",base+"/tasks",taskBody,taskKey).status());
            db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",tr,b.id);assertEquals(404,b.write("POST",base+"/tasks",taskBody,taskKey).status());
        }
    }
    @Test void invitationSingleWinnerAndReservationLexicalContracts() throws Exception {
        Client a=actor(null,null);String tr=trip(a),base="/api/trips/"+tr;Client b=actor(null,null),c=actor(null,null);
        Result invitation=a.write("POST",base+"/invitations",Map.of("role","editor"));String token=(String)invitation.item("invitation").get("token");
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<Result> x=pool.submit(()->b.write("POST","/api/invitations/accept",Map.of("token",token))),y=pool.submit(()->c.write("POST","/api/invitations/accept",Map.of("token",token)));
            assertEquals(List.of(200,404),java.util.stream.Stream.of(x.get().status(),y.get().status()).sorted().toList());
        }
        Map<String,Object> body=Input.map("title","예약","type","flight","amount","9007199254740993.00000000000000100","currency","USD","startLocal","2028-02-29T23:59","startZone","Asia/Seoul","endLocal","2028-02-29T08:00","endZone","US/Pacific");
        Result r=a.write("POST",base+"/reservations",body);assertEquals(201,r.status(),r.data().toString());assertEquals(body.get("amount"),r.item("reservation").get("amount"));assertEquals("US/Pacific",r.item("reservation").get("endZone"));
        for(Map<String,Object> invalid:List.of(with(body,"amount",1),with(body,"startLocal","2027-02-29T12:00"),with(body,"startZone","Mars/Unknown"),with(body,"note","no")))assertEquals(400,a.write("POST",base+"/reservations",invalid).status());
    }
    @Test void realBytesRangesHeadAllFormatsAndTombstoneReplay() throws Exception {
        Client a=actor(null,null);String tr=trip(a),reservation=reservation(a,tr),path=path(tr,reservation);
        for(String mime:List.of("image/png","image/jpeg","image/webp","application/pdf")) {
            byte[] bytes=Files.readAllBytes(Path.of("/fixtures/"+switch(mime){case "image/png"->"pixel.png";case "image/jpeg"->"pixel.jpg";case "image/webp"->"pixel.webp";default->"예약 확인.pdf";}));
            String name="가상 +!'()."+switch(mime){case "image/png"->"png";case "image/jpeg"->"jpg";case "image/webp"->"webp";default->"pdf";},key=Sql.id();
            Result uploaded=a.upload(path,bytes,key,mime,name);assertEquals(201,uploaded.status(),uploaded.data().toString());String content=path+"/"+uploaded.id("attachment")+"/content";
            assertArrayEquals(bytes,a.get(content).bytes());long count=storage.hashBytes.get();
            Result download=a.get(content+"?download=1");assertArrayEquals(bytes,download.bytes());assertTrue(download.headers().firstValue("content-disposition").orElseThrow().startsWith("attachment;"));assertEquals("DENY",download.headers().firstValue("x-frame-options").orElseThrow());assertEquals("nosniff",download.headers().firstValue("x-content-type-options").orElseThrow());count=storage.hashBytes.get();
            Result head=a.call("HEAD",content,null,null,Map.of());assertEquals(200,head.status());assertEquals(0,head.bytes().length);assertEquals(count,storage.hashBytes.get());
            Result part=a.call("GET",content,null,null,Map.of("Range","bytes=0-0"));assertEquals(206,part.status());assertArrayEquals(Arrays.copyOf(bytes,1),part.bytes());assertEquals(bytes.length,storage.hashBytes.get()-count);
            assertEquals(416,a.call("GET",content,null,null,Map.of("Range","bytes=0-1,4-5")).status());
            assertEquals(201,a.upload(path,bytes,key,mime,name).status());
            assertEquals(409,a.upload(path,bytes,key,mime,"renamed."+name.substring(name.lastIndexOf('.')+1)).status());
            String deleteKey=Sql.id();assertEquals(200,a.write("DELETE",path+"/"+uploaded.id("attachment"),Map.of("version",1),deleteKey).status());assertEquals(200,a.write("DELETE",path+"/"+uploaded.id("attachment"),Map.of("version",1),deleteKey).status());
            assertEquals(404,a.get(content).status());assertEquals(410,a.upload(path,bytes,key,mime,name).status());
        }
    }
    @Test void rejectedContentAndConcurrentCountBound() throws Exception {
        Client a=actor(null,null);String tr=trip(a),path=path(tr,reservation(a,tr));byte[] png=Files.readAllBytes(Path.of("/fixtures/pixel.png"));
        assertEquals(400,a.upload(path,new byte[0],Sql.id(),"image/png","empty.png").status());assertEquals(415,a.upload(path,"<svg/>".getBytes(),Sql.id(),"image/png","fake.png").status());
        assertEquals(400,a.upload(path,png,Sql.id(),"image/png","../x.png").status());assertEquals(415,a.upload(path,png,Sql.id(),"image/heic","x.heic").status());
        for(int i=0;i<9;i++)assertEquals(201,a.upload(path,png,Sql.id(),"image/png","pixel.png").status());
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            Future<Result>x=pool.submit(()->a.upload(path,png,Sql.id(),"image/png","pixel.png")),y=pool.submit(()->a.upload(path,png,Sql.id(),"image/png","pixel.png"));
            assertEquals(List.of(201,409),java.util.stream.Stream.of(x.get().status(),y.get().status()).sorted().toList());
        }
        assertEquals(10,((List<?>)a.get(path).data().get("attachments")).size());
    }
    @Test @SuppressWarnings("unchecked") void actualNodeCredentialsFingerprintsInterruptedImportAndExactReimport() throws Exception {
        Path legacy=Path.of("/legacy");List<Map<String,Object>> vectors=json.readValue(Files.readString(legacy.resolve("vectors.json")),List.class);
        for(Map<String,Object> v:vectors) {
            assertTrue(auth.passwords.matches(MutationService.utf8((String)v.get("password")),(String)v.get("credential")));
            assertFalse(auth.passwords.matches("incorrect-value",(String)v.get("credential")));
        }
        AtomicBoolean once=new AtomicBoolean();storage.hook=p->{if(p.equals("importFile") && once.compareAndSet(false,true))throw new IllegalStateException("Synthetic interruption");};
        assertThrows(IllegalStateException.class,()->importer.run(legacy.resolve("export/manifest.json")));assertEquals(0,db.queryForObject("SELECT count(*) FROM users",Integer.class));
        once.set(false);storage.hook=p->{if(p.equals("importBeforeCommit") && once.compareAndSet(false,true))throw new IllegalStateException("Synthetic transaction interruption");};
        assertThrows(IllegalStateException.class,()->importer.run(legacy.resolve("export/manifest.json")));assertEquals(0,db.queryForObject("SELECT count(*) FROM users",Integer.class));
        storage.hook=p->{};importer.run(legacy.resolve("export/manifest.json"));importer.run(legacy.resolve("export/manifest.json"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM trip_history",Integer.class));
        assertEquals(4,db.queryForObject("SELECT count(*) FROM users",Integer.class));assertEquals(0,db.queryForObject("SELECT count(*) FROM sessions",Integer.class));
        List<Map<String,Object>> requests=json.readValue(Files.readString(legacy.resolve("requests.json")),List.class);
        for(Map<String,Object> r:requests)if(r.get("binary")==null)assertEquals(db.queryForObject("SELECT fingerprint FROM idempotency WHERE actor_id=? AND key=?",String.class,r.get("actorId"),r.get("key")),MutationService.fingerprint((String)r.get("method"),(String)r.get("path"),r.get("body")));
        for(Map<String,Object> v:vectors) {
            Client c=new Client();c.get("/api/session");assertEquals(200,c.write("POST","/api/login",Map.of("username",v.get("username"),"password",v.get("password"))).status());
            for(Map<String,Object> r:requests)if(r.get("actorId").equals(v.get("id"))) {
                if(r.get("binary")!=null) {
                    String name=URLDecoder.decode((String)r.get("binary"),StandardCharsets.UTF_8);String file=name.equals("deleted.png")?"pixel.png":name;
                    String mime=file.endsWith(".pdf")?"application/pdf":file.endsWith(".jpg")?"image/jpeg":file.endsWith(".webp")?"image/webp":"image/png";
                    Result result=c.upload((String)r.get("path"),Files.readAllBytes(Path.of("/fixtures/"+file)),(String)r.get("key"),mime,name);assertEquals(name.equals("deleted.png")?410:201,result.status());
                } else {
                    Result result=c.write((String)r.get("method"),(String)r.get("path"),r.get("body"),(String)r.get("key"));assertEquals(((Number)r.get("status")).intValue(),result.status(),r.get("path").toString());
                }
            }
        }
        importer.run(legacy.resolve("export/manifest.json"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM trip_history",Integer.class));
        db.update("UPDATE reservations SET amount='1.000' WHERE amount IS NOT NULL");assertThrows(IOException.class,()->importer.run(legacy.resolve("export/manifest.json")));
    }
    @Test void realSocketRateLimitsActorSeparationAnonymousSessionAndAuth() throws Exception {
        Client a=actor(null,null),b=actor(null,null);
        for(int i=0;i<600;i++)assertEquals(200,a.get("/api/trips").status());assertEquals(429,a.get("/api/trips").status());assertEquals(200,b.get("/api/trips").status());
        Client anonymous=new Client("127.0.0.5");for(int i=0;i<600;i++)assertEquals(401,anonymous.get("/api/trips").status());assertEquals(429,anonymous.get("/api/trips").status());
        Client sessions=new Client("127.0.0.6");for(int i=0;i<60;i++){sessions.cookie="";assertEquals(200,sessions.get("/api/session").status());}sessions.cookie="";assertEquals(429,sessions.get("/api/session").status());
        Client login=new Client("127.0.0.7");login.get("/api/session");for(int i=0;i<20;i++)assertEquals(400,login.write("POST","/api/login",Map.of()).status());assertEquals(429,login.call("POST","/api/login",Map.of(),null,Map.of("X-Forwarded-For","203.0.113.99")).status());
    }
    @Test void fourPasswordWorkersAreNonqueuedAndRevokedSessionsCannotRotate() throws Exception {
        Client owner=actor(null,null);String password="synthetic-password-12345";db.update("UPDATE users SET credential=? WHERE id=?",auth.passwords.encode(password),owner.id);
        List<Client> clients=new ArrayList<>();for(int i=0;i<5;i++){Client c=new Client("127.0.0.8");c.get("/api/session");clients.add(c);}
        CountDownLatch held=new CountDownLatch(4),release=new CountDownLatch(1);auth.hook=p->{held.countDown();StorageRecoveryTest.await(release);};
        try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<Result>> pending=new ArrayList<>();for(int i=0;i<4;i++){Client c=clients.get(i);pending.add(pool.submit(()->c.write("POST","/api/login",Map.of("username","u"+owner.id,"password",password))));}
            StorageRecoveryTest.await(held);assertEquals(429,clients.get(4).write("POST","/api/login",Map.of("username","u"+owner.id,"password",password)).status());
            for(Client c:clients.subList(0,4))db.update("DELETE FROM sessions WHERE token_hash=?",AuthenticationService.digest(c.cookie.substring(15)));
            release.countDown();for(Future<Result> r:pending)assertEquals(401,r.get().status());
        } finally {release.countDown();auth.hook=p->{};}
    }
    @Test void currentRoleAfterHeldJsonAndCachedResponseCannotLeak() throws Exception {
        Client a=actor(null,null);String tr=trip(a),path="/api/trips/"+tr+"/tasks";Client editor=actor("editor",tr);String key=Sql.id();assertEquals(201,editor.write("POST",path,taskBody,key).status());
        byte[] payload=MutationService.json(taskBody).getBytes(StandardCharsets.UTF_8);CountDownLatch reading=new CountDownLatch(1);storage.hook=p->{if(p.equals("jsonInput"))reading.countDown();};
        try(Socket socket=new Socket("127.0.0.1",port)) {
            socket.setSoTimeout(5000);OutputStream out=socket.getOutputStream();String headers="POST "+path+" HTTP/1.1\r\nHost: 127.0.0.1:"+port+"\r\nOrigin: "+origin()+"\r\nCookie: "+editor.cookie+"\r\nX-CSRF-Token: "+editor.csrf+"\r\nIdempotency-Key: "+key+"\r\nContent-Type: application/json\r\nContent-Length: "+payload.length+"\r\nConnection: close\r\n\r\n";
            out.write(headers.getBytes(StandardCharsets.US_ASCII));out.write(payload,0,1);out.flush();StorageRecoveryTest.await(reading);
            assertEquals(0,db.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND state='idle in transaction'",Integer.class));
            db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,editor.id);out.write(payload,1,payload.length-1);out.flush();String response=new String(socket.getInputStream().readAllBytes(),StandardCharsets.UTF_8);assertTrue(response.startsWith("HTTP/1.1 403"));assertFalse(response.contains("가상 준비"));
        }
    }
    @Test @SuppressWarnings("unchecked") void actualNodeCanonicalDuplicateNullUnicodeAndZoneVectors() throws Exception {
        List<Map<String,Object>> vectors=json.readValue(Files.readString(Path.of("/extra-fixtures/canonical-vectors.json")),List.class);
        for(Map<String,Object> v:vectors)assertEquals(v.get("fingerprint"),MutationService.fingerprint((String)v.get("method"),(String)v.get("path"),json.readValue((String)v.get("raw"),Object.class)));
        List<String> zones=json.readValue(Files.readString(Path.of("/extra-fixtures/zone-vectors.json")),List.class);
        for(String zone:zones)assertEquals(zone,new ReservationService(db,new TripService(db),new HistoryService(db,new TripService(db))).input(Input.map("title","가상","type","stay","startLocal","2028-02-29T12:00","startZone",zone),false).get("startZone"));
        Files.writeString(Path.of("target/zone-catalog.json"),MutationService.json(ReservationService.ZONES));
    }
    @Test void decimalTwentyMegabytesChunkedOverflowAndDecodedImageBudget() throws Exception {
        Client a=actor(null,null);String tr=trip(a),path=path(tr,reservation(a,tr));byte[] exact=Files.readAllBytes(Path.of("/extra-fixtures/near-limit.png"));assertEquals(20000000,exact.length);
        assertEquals(415,a.upload(path,Files.readAllBytes(Path.of("/extra-fixtures/inflate-bound.png")),Sql.id(),"image/png","large-decoded.png").status());
        Result saved=a.upload(path,exact,Sql.id(),"image/png","at-limit.png");assertEquals(201,saved.status());assertArrayEquals(exact,a.get(path+"/"+saved.id("attachment")+"/content").bytes());
        byte[] oversized=Arrays.copyOf(exact,exact.length+1);HttpRequest request=HttpRequest.newBuilder(URI.create(origin()+path)).header("Origin",origin()).header("Cookie",a.cookie).header("X-CSRF-Token",a.csrf).header("Idempotency-Key",Sql.id()).header("Content-Type","image/png").header("X-File-Name","overflow.png").POST(HttpRequest.BodyPublishers.ofInputStream(()->new ByteArrayInputStream(oversized))).build();
        assertEquals(413,a.http.send(request,HttpResponse.BodyHandlers.discarding()).statusCode());assertEquals(1,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
    }
    Socket heldBinary(Client c,String path,byte[] bytes) throws Exception {
        Socket socket=new Socket("127.0.0.1",port);socket.setSoTimeout(65000);String headers="POST "+path+" HTTP/1.1\r\nHost: 127.0.0.1:"+port+"\r\nOrigin: "+origin()+"\r\nCookie: "+c.cookie+"\r\nX-CSRF-Token: "+c.csrf+"\r\nIdempotency-Key: "+Sql.id()+"\r\nContent-Type: image/png\r\nX-File-Name: held.png\r\nContent-Length: "+bytes.length+"\r\nConnection: close\r\n\r\n";
        socket.getOutputStream().write(headers.getBytes(StandardCharsets.US_ASCII));socket.getOutputStream().write(bytes,0,8);socket.getOutputStream().flush();return socket;
    }
    @Test void twoReceivesThirdNonqueuedAndCurrentRoleAfterBinaryInput() throws Exception {
        Client a=actor(null,null);String tr=trip(a),path=path(tr,reservation(a,tr));Client editor=actor("editor",tr);byte[] bytes=Files.readAllBytes(Path.of("/fixtures/pixel.png"));
        try(Socket first=heldBinary(editor,path,bytes);Socket second=heldBinary(editor,path,bytes)) {
            long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);while(storage.receives.availablePermits()!=0 && System.nanoTime()<until)Thread.onSpinWait();assertEquals(0,storage.receives.availablePermits());
            assertEquals(429,a.upload(path,bytes,Sql.id(),"image/png","pixel.png").status());assertEquals(0,db.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND state='idle in transaction'",Integer.class));
            db.update("UPDATE memberships SET role='viewer' WHERE trip_id=? AND user_id=?",tr,editor.id);
            for(Socket socket:List.of(first,second)) {socket.getOutputStream().write(bytes,8,bytes.length-8);socket.getOutputStream().flush();assertTrue(new String(socket.getInputStream().readAllBytes(),StandardCharsets.UTF_8).startsWith("HTTP/1.1 403"));}
        }
        assertEquals(0,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
    }
    @Test void taskReplayKeepsLegacyValidationPrecedenceAndDoesNotRevalidateHistoricalAssignee() throws Exception {
        Client a=actor(null,null);String tr=trip(a),base="/api/trips/"+tr+"/tasks";Client assignee=actor("editor",tr);String key=Sql.id();Map<String,Object> raw=with(taskBody,"assigneeId",assignee.id);
        Result saved=a.write("POST",base,raw,key);assertEquals(201,saved.status());assertEquals(409,a.write("POST",base,Map.of("unknown",true),key).status());
        assertEquals("IDEMPOTENCY_KEY",a.call("POST",base,Map.of("unknown",true),null,Map.of()).item("error").get("code"));
        db.update("UPDATE tasks SET assignee_id=NULL WHERE id=?",saved.id("task"));db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",tr,assignee.id);
        assertEquals(201,a.write("POST",base,raw,key).status());assertEquals(1,db.queryForObject("SELECT count(*) FROM tasks",Integer.class));
    }
    @Test void coarseSocketIpBoundaryUsesRealPeerAndIgnoresForwardedHeaders() throws Exception {
        Client source=actor(null,null),peer=new Client("127.0.0.9"),other=new Client("127.0.0.10");peer.cookie=source.cookie;peer.csrf=source.csrf;other.cookie=source.cookie;other.csrf=source.csrf;
        WebConfiguration.Admission filter=(WebConfiguration.Admission)admission.getFilter();
        // Precondition the real limiter's isolated-test counter; only the last two boundary calls use HTTP.
        for(int i=0;i<119999;i++)filter.limiter.check("ip:127.0.0.9",120000,60000);
        assertEquals(200,peer.get("/api/trips").status());assertEquals(429,peer.call("GET","/api/trips",null,null,Map.of("X-Forwarded-For","198.51.100.25")).status());assertEquals(200,other.get("/api/trips").status());
    }
    /** Explicit opt-in command-line fixture/generator; never registered as a production HTTP route. */
    public static class Load {
        static final JsonMapper JSON=JsonMapper.builder().build();
        public static void main(String[] args) throws Exception {
            if(args.length==2 && args[0].equals("metrics")){metrics(Integer.parseInt(args[1]));return;}
            if(args.length<2)throw new IllegalArgumentException("Explicit seed/generate mode and private manifest required");
            if(args[0].equals("seed"))seed(Path.of(args[1]));
            else if(args[0].equals("generate") && args.length==5)generate(Path.of(args[1]),args[2],args[3],Path.of(args[4]));
            else throw new IllegalArgumentException("Unknown load operation");
        }
        static void seed(Path output) throws Exception {
            if(!"yes".equals(System.getenv("YEOMOA_SYNTHETIC_LOAD_OPT_IN")))throw new IllegalStateException("Explicit synthetic fixture opt-in required");
            org.springframework.boot.SpringApplication application=new org.springframework.boot.SpringApplication(YeomoaApplication.class);application.setWebApplicationType(org.springframework.boot.WebApplicationType.NONE);
            try(var context=application.run()) {
                JdbcTemplate db=context.getBean(JdbcTemplate.class);AuthenticationService auth=context.getBean(AuthenticationService.class);
                FileStorage storage=context.getBean(FileStorage.class);MutationService tx=context.getBean(MutationService.class);
                if(db.queryForObject("SELECT count(*) FROM users",Long.class)!=0 || db.queryForObject("SELECT count(*) FROM trips",Long.class)!=0)throw new IllegalStateException("Fresh empty candidate fixture target required");
                String credential=auth.passwords.encode("Synthetic-only-load-password");List<Map<String,Object>> actors=new ArrayList<>();
                for(int g=0;g<100;g++) {
                    int group=g;
                    tx.transaction(()->{
                        String trip="load-trip-"+group;db.update("INSERT INTO trips(id,name,destination,created_at) VALUES(?,?,?,?)",trip,"합성 부하 여행 "+group,"가상 도시",System.currentTimeMillis());
                        for(int n=0;n<10;n++) {
                            int index=group*10+n;String id="load-user-"+index,raw=auth.token(),csrf=auth.token(),role=n==0?"admin":n>=8?"viewer":"editor";
                            db.update("INSERT INTO users VALUES(?,?,?,?)",id,id,"합성 사용자 "+index,credential);db.update("INSERT INTO memberships(trip_id,user_id,role) VALUES(?,?,?)",trip,id,role);
                            db.update("INSERT INTO sessions VALUES(?,?,?,?)",AuthenticationService.digest(raw),id,csrf,System.currentTimeMillis()+86400000);
                            actors.add(Input.map("id",id,"trip",trip,"cookie","yeomoa_session="+raw,"csrf",csrf,"task","load-task-"+group+"-"+n,"reservation","load-res-"+group+"-0","version",1,"write",!role.equals("viewer")));
                        }
                        for(int n=0;n<30;n++)db.update("INSERT INTO tasks(id,trip_id,creator_id,name,status,scope,created_at) VALUES(?,?,?,?,'todo',?,?)","load-task-"+group+"-"+n,trip,"load-user-"+(group*10+(n%10)),"합성 준비 "+n,n<20?"shared":"private",System.currentTimeMillis());
                        for(int n=0;n<5;n++)db.update("INSERT INTO reservations(id,trip_id,title,type,booking_status,payment_status,created_at) VALUES(?,?,?,'stay','pending','unpaid',?)","load-res-"+group+"-"+n,trip,"합성 예약 "+n,System.currentTimeMillis());
                        return null;
                    });
                }
                byte[] pixel=Files.readAllBytes(Path.of("/fixtures/pixel.png"));
                for(int group=0;group<10;group++) {
                    Path stage=storage.stage();Files.write(stage,pixel);FileStorage.forceFile(stage);String sha=MutationService.sha(pixel),key=storage.promote(new FileStorage.Staged(stage,pixel.length,sha));
                    db.update("INSERT INTO attachments(id,reservation_id,name,mime,size,storage_key,sha256,created_at,state) VALUES(?,?,'synthetic.png','image/png',?,?,?,?,'ready')","load-file-"+group,"load-res-"+group+"-0",pixel.length,key,sha,System.currentTimeMillis());
                }
                db.update("UPDATE storage_usage SET active_bytes=? WHERE id=1",pixel.length*10);
                Map<String,Object> manifest=Input.map("version",1,"namespace",System.getenv("YEOMOA_NAMESPACE"),"users",actors,"fixture",Input.map("trips",100,"memberships",1000,"sharedTasksPerTrip",20,"privateTasksPerTrip",10,"reservationsPerTrip",5,"credentials","one real Java scrypt encoding shared by synthetic fixture accounts; sessions independently random"));
                Files.writeString(output,MutationService.json(manifest),StandardOpenOption.CREATE_NEW);FileStorage.privateFile(output);FileStorage.forceFile(output);
                System.out.println("Synthetic load fixture ready: 1000 distinct authenticated sessions.");
            }
        }
        static void metrics(int seconds) throws Exception {
            if(!"yes".equals(System.getenv("YEOMOA_METRICS_TEST_OPT_IN")) || seconds<1 || seconds>300)throw new IllegalArgumentException("Bounded candidate-only diagnostics required");
            com.sun.tools.attach.VirtualMachine vm=com.sun.tools.attach.VirtualMachine.attach("1");String address;
            try {address=vm.startLocalManagementAgent();}finally {vm.detach();}
            try(var connector=javax.management.remote.JMXConnectorFactory.connect(new javax.management.remote.JMXServiceURL(address))) {
                var server=connector.getMBeanServerConnection();long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(seconds);
                while(System.nanoTime()<until) {
                    Map<String,Object> values=new LinkedHashMap<>();values.put("time",System.currentTimeMillis());
                    for(var name:server.queryNames(new javax.management.ObjectName("com.zaxxer.hikari:type=Pool (*)"),null)) {
                        for(String attribute:List.of("ActiveConnections","IdleConnections","TotalConnections","ThreadsAwaitingConnection"))values.put(attribute,server.getAttribute(name,attribute));
                    }
                    var heap=(javax.management.openmbean.CompositeData)server.getAttribute(new javax.management.ObjectName("java.lang:type=Memory"),"HeapMemoryUsage");values.put("heapUsed",heap.get("used"));values.put("heapCommitted",heap.get("committed"));
                    long count=0,time=0;for(var name:server.queryNames(new javax.management.ObjectName("java.lang:type=GarbageCollector,name=*"),null)){count+=((Number)server.getAttribute(name,"CollectionCount")).longValue();time+=((Number)server.getAttribute(name,"CollectionTime")).longValue();}
                    values.put("gcCount",count);values.put("gcMillis",time);values.put("threads",server.getAttribute(new javax.management.ObjectName("java.lang:type=Threading"),"ThreadCount"));
                    System.out.println(MutationService.json(values));System.out.flush();TimeUnit.SECONDS.sleep(2);
                }
            }
        }
        record Sample(String endpoint,int status,long nanos,boolean steady) {}
        @SuppressWarnings("unchecked") static void generate(Path input,String connect,String origin,Path output) throws Exception {
            Map<String,Object> manifest=JSON.readValue(Files.readString(input),Map.class);
            if(!((String)manifest.get("namespace")).startsWith("yeomoa-spring-"))throw new IllegalArgumentException("Candidate marker missing");
            List<Map<String,Object>> users=(List<Map<String,Object>>)manifest.get("users");if(users.size()!=1000)throw new IllegalArgumentException("1000 distinct sessions required");
            var samples=new ConcurrentLinkedQueue<Sample>();var actions=new java.util.concurrent.atomic.LongAdder();var steadyActions=new java.util.concurrent.atomic.LongAdder();var active=new java.util.concurrent.atomic.AtomicInteger();
            HttpClient client=HttpClient.newBuilder().connectTimeout(java.time.Duration.ofSeconds(3)).version(HttpClient.Version.HTTP_1_1).build();
            String host=URI.create(origin).getRawAuthority();
            for(Map<String,Object> user:users)if(Boolean.TRUE.equals(user.get("write"))) {
                HttpRequest request=HttpRequest.newBuilder(URI.create(connect+"/api/trips/"+user.get("trip")+"/tasks/"+user.get("task"))).timeout(java.time.Duration.ofSeconds(5)).header("Cookie",(String)user.get("cookie")).header("Host",host).GET().build();
                HttpResponse<String> response=client.send(request,HttpResponse.BodyHandlers.ofString());if(response.statusCode()!=200)throw new IllegalStateException("Load preflight current task authorization failed");
                Map<String,Object> current=JSON.readValue(response.body(),Map.class);user.put("version",((Map<String,Object>)current.get("task")).get("version"));
            }
            long start=System.nanoTime(),steady=start+TimeUnit.SECONDS.toNanos(60),finish=steady+TimeUnit.SECONDS.toNanos(120);
            try(ExecutorService pool=Executors.newVirtualThreadPerTaskExecutor()) {
                List<Future<?>> work=new ArrayList<>();
                for(int index=0;index<users.size();index++) {
                    int actorIndex=index;Map<String,Object> user=users.get(index);
                    work.add(pool.submit(()->{
                        sleepUntil(start+TimeUnit.MILLISECONDS.toNanos(actorIndex*60L));active.incrementAndGet();int turn=0;long version=((Number)user.get("version")).longValue();
                        while(System.nanoTime()<finish) {
                            int choice=(actorIndex*37+turn*17)%100;
                            // Swap viewer edit slots with a paired editor's reservation-list slots; preserve all scenario proportions.
                            if(actorIndex%10>=8 && choice>=95)choice-=22;
                            else if((actorIndex%10==2 || actorIndex%10==3) && choice>=73 && choice<=77)choice+=22;
                            String base="/api/trips/"+user.get("trip");List<String> paths=new ArrayList<>();
                            if(choice<25)paths.add("/api/trips");
                            else {paths.add(base);paths.add(base+"/tasks");paths.add(base+"/members");if(choice>=60 && choice<80)paths.add(base+"/reservations");if(choice>=80 && choice<95){paths.add(base+"/reservations/"+user.get("reservation"));paths.add(base+"/reservations/"+user.get("reservation")+"/attachments");}}
                            boolean measured=System.nanoTime()>=steady;List<CompletableFuture<Void>> calls=new ArrayList<>();
                            for(String path:paths)calls.add(send(client,connect,origin,host,user,path,"GET",null,samples,measured));
                            CompletableFuture.allOf(calls.toArray(CompletableFuture[]::new)).join();
                            if(choice>=95) {
                                if(Boolean.TRUE.equals(user.get("write"))) {
                                    String path=base+"/tasks/"+user.get("task");Map<String,Object> body=Input.map("name","합성 준비 "+(actorIndex%10),"status",turn%2==0?"done":"todo","scope","shared","version",version);
                                    long before=System.nanoTime();int status=call(client,connect,origin,host,user,path,"PUT",body);samples.add(new Sample("PUT task",status,System.nanoTime()-before,measured));if(status==200)version++;
                                } else throw new IllegalStateException("Viewer edit scenario allocation is invalid");
                            }
                            actions.increment();if(measured)steadyActions.increment();turn++;sleepUntil(System.nanoTime()+TimeUnit.SECONDS.toNanos(10));
                        }
                    }));
                }
                for(Future<?> future:work)future.get();
            }
            List<Sample> measured=samples.stream().filter(Sample::steady).toList();Map<String,Object> endpoints=new TreeMap<>();
            for(String endpoint:measured.stream().map(Sample::endpoint).distinct().toList())endpoints.put(endpoint,stats(measured.stream().filter(s->s.endpoint().equals(endpoint)).toList()));
            long bad=measured.stream().filter(s->s.status()<200 || s.status()>=300).count();Map<String,Object> result=Input.map("namespace",manifest.get("namespace"),"clients",active.get(),"rampSeconds",60,"steadySeconds",120,"thinkSeconds",10,"actions",actions.sum(),"steadyActions",steadyActions.sum(),"steadyRps",measured.size()/120.0,"overall",stats(measured),"endpoints",endpoints,"unexpectedErrors",bad,"unexpectedFraction",measured.isEmpty()?1:bad/(double)measured.size(),"generator","MacBook containerized Java25 HttpClient via strict SSH loopback forward","fixture",manifest.get("fixture"));
            Files.writeString(output,MutationService.json(result),StandardOpenOption.CREATE_NEW);FileStorage.privateFile(output);System.out.println(MutationService.json(Input.map("clients",active.get(),"steadyRps",measured.size()/120.0,"overall",stats(measured),"unexpectedErrors",bad)));
        }
        static CompletableFuture<Void> send(HttpClient c,String connect,String origin,String host,Map<String,Object> user,String path,String method,Object body,ConcurrentLinkedQueue<Sample> samples,boolean steady) {
            long before=System.nanoTime();
            HttpRequest request=HttpRequest.newBuilder(URI.create(connect+path)).timeout(java.time.Duration.ofSeconds(5)).header("Cookie",(String)user.get("cookie")).header("Origin",origin).header("Host",host).GET().build();
            return c.sendAsync(request,HttpResponse.BodyHandlers.discarding()).handle((response,error)->{
                Throwable cause=error instanceof CompletionException?error.getCause():error;
                int status=error==null?response.statusCode():cause instanceof HttpTimeoutException?-1:0;
                samples.add(new Sample(endpoint(path),status,System.nanoTime()-before,steady));return null;
            });
        }
        static String endpoint(String path) {if(path.equals("/api/trips"))return "GET trips";if(path.endsWith("/attachments"))return "GET attachments";if(path.endsWith("/reservations"))return "GET reservations";if(path.contains("/reservations/"))return "GET reservation";if(path.endsWith("/tasks"))return "GET tasks";if(path.endsWith("/members"))return "GET members";return "GET trip";}
        static int call(HttpClient c,String connect,String origin,String host,Map<String,Object> user,String path,String method,Object body) {
            try {
                HttpRequest.Builder b=HttpRequest.newBuilder(URI.create(connect+path)).timeout(java.time.Duration.ofSeconds(5)).header("Cookie",(String)user.get("cookie")).header("Origin",origin).header("Host",host).header("X-CSRF-Token",(String)user.get("csrf"));
                if(body==null)b.GET();else b.header("Content-Type","application/json").header("Idempotency-Key",Sql.id()).method(method,HttpRequest.BodyPublishers.ofString(MutationService.json(body)));
                return c.send(b.build(),HttpResponse.BodyHandlers.discarding()).statusCode();
            } catch(HttpTimeoutException e) {return -1;}catch(Exception e) {return 0;}
        }
        static void sleepUntil(long until) {long remaining=until-System.nanoTime();if(remaining>0)try{TimeUnit.NANOSECONDS.sleep(remaining);}catch(InterruptedException e){Thread.currentThread().interrupt();}}
        static Map<String,Object> stats(List<Sample> samples) {
            long[] sorted=samples.stream().mapToLong(Sample::nanos).sorted().toArray();Map<String,Long> counts=new TreeMap<>();for(Sample s:samples)counts.merge(Integer.toString(s.status()),1L,Long::sum);
            return Input.map("requests",sorted.length,"p50ms",percentile(sorted,.5),"p95ms",percentile(sorted,.95),"p99ms",percentile(sorted,.99),"statuses",counts,"timeouts",samples.stream().filter(s->s.status()==-1).count());
        }
        static double percentile(long[] values,double quantile) {return values.length==0?0:values[Math.max(0,(int)Math.ceil(values.length*quantile)-1)]/1e6;}
    }
}
