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
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

@YeomoaIntegration
class ApiIntegrationTest extends ApiTestSupport {
    @Test void pngDeclaredBudgetAndCompleteRowsAreRequiredAtProtectedUpload() throws Exception {
        Client c=actor(null,null);String tr=trip(c),path=path(tr,reservation(c,tr));
        for(byte[] bytes:List.of(overflowPng(),png(10_000,10_000,16,6,0,new byte[1]),png(0xffffffffL,0xffffffffL,16,6,1,new byte[1]),
                png(2,2,8,0,0,new byte[5]),png(1,2,8,0,1,new byte[2]))) {
            assertTrue(bytes.length<200);assertEquals(415,c.upload(path,bytes,Sql.id(),"image/png","synthetic.png").status());
        }
        assertEquals(0,db.queryForObject("SELECT count(*) FROM attachments",Integer.class));
        for(byte[] bytes:List.of(png(2,2,8,0,0,new byte[6]),png(1,2,8,0,1,new byte[4])))assertEquals(201,c.upload(path,bytes,Sql.id(),"image/png","control.png").status());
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
