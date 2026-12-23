package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(classes={YeomoaApplication.class,ApiIntegrationTest.CommitFaultConfiguration.class},webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"yeomoa.storage.min-free-bytes=0"})
class HistoryTest {
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired AuthenticationService auth;
    @Autowired MutationService mutations;
    @Autowired HistoryService history;
    @Autowired ReservationService reservations;
    ApiIntegrationTest fixture;
    @BeforeEach void reset() {
        if(!System.getenv("YEOMOA_JDBC_URL").endsWith("/yeomoa_test") || !System.getenv("YEOMOA_NAMESPACE").endsWith("-test"))throw new IllegalStateException("Dedicated synthetic target required");
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(false);db.execute("TRUNCATE users,trips CASCADE");
        fixture=new ApiIntegrationTest();fixture.port=port;fixture.db=db;fixture.auth=auth;
    }
    String base(String trip) {return "/api/trips/"+trip;}
    String path(String trip) {return base(trip)+"/history";}
    long count() {return db.queryForObject("SELECT count(*) FROM trip_history",Long.class);}
    @SuppressWarnings("unchecked") List<Map<String,Object>> events(ApiIntegrationTest.Result result) {
        assertEquals(200,result.status(),result.data().toString());return (List<Map<String,Object>>)result.data().get("events");
    }
    @SuppressWarnings("unchecked") Map<String,Object> object(Map<String,Object> event,String key) {return (Map<String,Object>)event.get(key);}
    String create(ApiIntegrationTest.Client c,String trip,Map<String,Object> body) throws Exception {
        var result=c.write("POST",base(trip)+"/reservations",body);assertEquals(201,result.status(),result.data().toString());return result.id("reservation");
    }
    String entry(ApiIntegrationTest.Client c,String trip,int index) throws Exception {return fixture.planId(c,base(trip)+"/itinerary",index);}

    @Test void reservationCommandsHaveTrustedActorGroupsCurrentTitleAndNoSensitiveSnapshots() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin);var editor=fixture.actor("editor",trip);
        db.update("UPDATE users SET display_name='합성 편집자' WHERE id=?",editor.id);
        assertTrue(events(admin.get(path(trip))).isEmpty());
        Map<String,Object> body=Input.map("title","이전 이름","type","stay","provider","PRIVATE_PROVIDER","confirmationNumber","PRIVATE_REFERENCE","amount","123.4500","currency","USD");
        String id=create(admin,trip,body),p=base(trip)+"/reservations/"+id;
        Map<String,Object> edit=new LinkedHashMap<>(body);edit.putAll(Input.map("version",1,"title","현재 합성 예약","bookingStatus","cancelled","paymentStatus","refunded","startLocal","2027-01-21T09:30","startZone","Asia/Seoul"));
        assertEquals(200,editor.write("PUT",p,edit).status());
        var result=admin.get(path(trip));var rows=events(result);assertEquals(2,rows.size());var event=rows.getFirst();
        assertEquals("reservation.cancelled",event.get("eventCode"));assertEquals(Set.of("identity","booking_status","payment_status","timing"),new HashSet<>((List<?>)event.get("fieldGroups")));
        assertEquals(editor.id,object(event,"actor").get("id"));assertEquals("합성 편집자",object(event,"actor").get("displayName"));
        assertEquals("현재 합성 예약",object(rows.getLast(),"subject").get("label"));
        java.time.Instant.parse((String)event.get("occurredAt"));
        String exposed=new String(result.bytes(),java.nio.charset.StandardCharsets.UTF_8),stored=db.queryForObject("SELECT json_agg(h)::text FROM trip_history h",String.class);
        for(String forbidden:List.of("PRIVATE_PROVIDER","PRIVATE_REFERENCE","123.45","USD","이전 이름","2027-01-21T09:30","startLocal","email","password")) {assertFalse(exposed.contains(forbidden),forbidden);assertFalse(stored.contains(forbidden),forbidden);}
        edit.putAll(Input.map("version",2,"bookingStatus","confirmed","paymentStatus","paid","amount","999.00"));assertEquals(200,editor.write("PUT",p,edit).status());
        assertEquals("reservation.updated",events(editor.get(path(trip))).getFirst().get("eventCode"));
        assertEquals(List.of("booking_status","payment_status","cost"),events(editor.get(path(trip))).getFirst().get("fieldGroups"));
    }
    @Test void noopsNumericNormalizationRetriesLostAckAndRollbackDoNotInventHistory() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c),p=base(trip)+"/reservations",key=Sql.id();
        Map<String,Object> body=Input.map("title","합성 예약","type","stay","amount","12.00","currency","USD");
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(true);assertEquals(500,c.write("POST",p,body,key).status());
        var replay=c.write("POST",p,body,key);assertEquals(201,replay.status());assertEquals(1,count());String id=replay.id("reservation");
        assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElse(""));
        Map<String,Object> same=Input.map("title","합성 예약","type","stay","amount","12.0000","currency","USD","version",1);
        assertEquals(200,c.write("PUT",p+"/"+id,same).status());assertEquals(1,count());
        assertEquals(409,c.write("PUT",p+"/"+id,ApiIntegrationTest.with(same,"title","충돌")).status());assertEquals(1,count());
        assertEquals(409,c.write("POST",p,ApiIntegrationTest.with(body,"title","키 재사용"),key).status());
        assertThrows(IllegalStateException.class,()->mutations.transaction(()->{
            reservations.save(trip,null,c.id,reservations.input(Map.of("title","롤백 예약","type","stay"),false));throw new IllegalStateException("synthetic rollback");
        }));assertEquals(1,count());assertEquals(1,db.queryForObject("SELECT count(*) FROM reservations",Integer.class));
        // A failed history insert must also roll back the preceding domain write and receipt.
        db.execute("ALTER TABLE trip_history ADD CONSTRAINT synthetic_history_failure CHECK(event_code<>'reservation.updated')");
        try {assertEquals(500,c.write("PUT",p+"/"+id,Input.map("title","실패 예약","type","stay","version",2)).status());}
        finally {db.execute("ALTER TABLE trip_history DROP CONSTRAINT synthetic_history_failure");}
        assertEquals(1,count());assertEquals("합성 예약",c.get(p+"/"+id).item("reservation").get("title"));assertEquals(2,c.get(p+"/"+id).item("reservation").get("version"));
    }
    @Test void itineraryCreatesEditsMovesDeletesAndReordersOncePerCommand() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c),p=base(trip)+"/itinerary";var e=fixture.actor("editor",trip);
        assertEquals(201,c.write("POST",p,fixture.plan(1,"2027-01-21","합성 A")).status());String a=entry(c,trip,0);
        assertEquals(201,c.write("POST",p,fixture.plan(2,"2027-01-21","합성 B")).status());String b=entry(c,trip,1);
        var noop=fixture.plan(3,"2027-01-21","합성 A");assertEquals(200,c.write("PUT",p+"/"+a,noop).status());assertEquals(2,count());
        Map<String,Object> order=Input.map("version",4,"day","2027-01-21","ids",List.of(a,b));assertEquals(200,c.write("PUT",p+"/order",order).status());assertEquals(2,count());
        order.putAll(Input.map("version",5,"ids",List.of(b,a)));String key=Sql.id();assertEquals(200,e.write("PUT",p+"/order",order,key).status());assertEquals(200,e.write("PUT",p+"/order",order,key).status());assertEquals(3,count());
        var latest=events(c.get(path(trip))).getFirst();assertEquals("itinerary.reordered",latest.get("eventCode"));assertEquals("day",object(latest,"subject").get("kind"));assertEquals("2027-01-21",object(latest,"subject").get("day"));assertEquals(e.id,object(latest,"actor").get("id"));
        var edited=fixture.plan(6,"2027-01-21","합성 편집");edited.put("durationMinutes",30.0);assertEquals(200,e.write("PUT",p+"/"+a,edited).status());
        edited.putAll(Input.map("version",7,"durationMinutes",30));assertEquals(200,e.write("PUT",p+"/"+a,edited).status());assertEquals(4,count());
        var moved=fixture.plan(8,"2027-01-22","합성 편집");moved.put("durationMinutes",30);assertEquals(200,e.write("PUT",p+"/"+a,moved).status());assertEquals(5,count());
        latest=events(c.get(path(trip))).getFirst();assertEquals("itinerary.moved",latest.get("eventCode"));assertEquals(List.of("day"),latest.get("fieldGroups"));
        key=Sql.id();assertEquals(200,e.write("DELETE",p+"/"+a,Map.of("version",9),key).status());assertEquals(200,e.write("DELETE",p+"/"+a,Map.of("version",9),key).status());assertEquals(6,count());
        for(var event:events(c.get(path(trip))))if(a.equals(object(event,"subject").get("id"))) {assertEquals("unavailable",object(event,"subject").get("labelState"));assertFalse(object(event,"subject").get("label").toString().contains("합성 편집"));}
        assertEquals(409,c.write("PUT",p+"/order",Input.map("version",10,"day","2027-01-21","ids",List.of(a,b))).status());assertEquals(6,count());
    }
    @Test void currentMembershipEveryPageWithViewerIsolationAndNoUnrelatedPrivateEvents() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c);var editor=fixture.actor("editor",trip);var viewer=fixture.actor("viewer",trip);var outside=fixture.actor(null,null);
        String other=fixture.trip(outside);create(c,trip,Map.of("title","합성 예약","type","stay"));
        assertEquals(true,c.get("/api/session").item("features").get("history"));
        for(var reader:List.of(c,editor,viewer))assertEquals(1,events(reader.get(path(trip))).size());
        assertEquals(404,outside.get(path(trip)).status());assertEquals(404,c.get(path(other)).status());assertEquals(401,fixture.new Client().get(path(trip)).status());
        assertEquals(403,viewer.write("POST",base(trip)+"/reservations",Map.of("title","거부","type","stay")).status());
        assertEquals(201,c.write("POST",base(trip)+"/tasks",ApiIntegrationTest.with(fixture.taskBody,"scope","private")).status());
        assertEquals(201,c.write("POST",base(trip)+"/tasks",fixture.taskBody).status());assertEquals(201,c.write("POST",base(trip)+"/places",Map.of("name","합성 장소")).status());assertEquals(1,count());
        create(c,trip,Map.of("title","두 번째 예약","type","stay"));String cursor=(String)viewer.get(path(trip)+"?limit=1").data().get("nextCursor");assertNotNull(cursor);
        db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",trip,viewer.id);assertEquals(404,viewer.get(path(trip)+"?cursor="+cursor).status());
        db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",trip,c.id);var row=events(editor.get(path(trip))).getFirst();assertNull(object(row,"actor").get("id"));assertEquals("이전 동행자",object(row,"actor").get("displayName"));
    }
    @Test void formerActorIsAnonymousUntilRejoiningAndAfterRemoval() throws Exception {
        var admin=fixture.actor(null,null);
        String trip=fixture.trip(admin), b=base(trip);
        var editor=fixture.actor("editor",trip);
        fixture.reservation(editor,trip);
        var event=events(admin.get(path(trip))).getFirst();
        assertEquals(editor.id,object(event,"actor").get("id"));
        assertEquals(200,editor.write("POST",b+"/leave",Map.of("version",1)).status());
        assertEquals(200,editor.write("PUT","/api/account/profile",
            Map.of("version",1,"displayName","다른 여행에서 쓰는 이름")).status());
        var anonymous=Input.map("id",null,"displayName","이전 동행자");
        var hidden=events(admin.get(path(trip))).getLast();
        assertEquals(event.get("id"),hidden.get("id"));
        assertEquals(anonymous,object(hidden,"actor"));

        var invitation=admin.write("POST",b+"/invitations",Map.of("role","viewer")).item("invitation");
        assertEquals(200,editor.write("POST","/api/invitations/accept",Map.of("token",invitation.get("token"))).status());
        assertEquals(Map.of("id",editor.id,"displayName","다른 여행에서 쓰는 이름"),
            object(events(admin.get(path(trip))).getLast(),"actor"));
        assertEquals(200,admin.write("POST",b+"/remove-member",
            Map.of("memberId",editor.id,"version",3,"adminVersion",1)).status());
        assertEquals(anonymous,object(events(admin.get(path(trip))).getLast(),"actor"));
    }

    @Test void readPositionIsPrivateMonotonicAndBoundedByDisplayedActivity() throws Exception {
        var admin=fixture.actor(null,null);
        String trip=fixture.trip(admin), b=base(trip), read=path(trip)+"/read";
        var viewer=fixture.actor("viewer",trip);
        var editor=fixture.actor("editor",trip);
        var outsider=fixture.actor(null,null);
        fixture.reservation(admin,trip);
        var first=events(viewer.get(path(trip))).getFirst();
        assertEquals(true,first.get("unread"));
        assertEquals(false,events(admin.get(path(trip))).getFirst().get("unread"));
        var request=Map.of("throughId",first.get("id"));
        assertEquals(404,outsider.write("PUT",read,request).status());
        assertEquals(400,viewer.write("PUT",read,request,null).status());
        assertEquals(403,viewer.call("PUT",read,request,Sql.id(),Map.of("X-CSRF-Token","bad")).status());
        for(Object invalid:List.of("0",1,"01","99999999999999999999","-1","99999999999999"))
            assertEquals(400,viewer.write("PUT",read,Map.of("throughId",invalid)).status());
        String other=fixture.trip(viewer);
        fixture.reservation(viewer,other);
        assertEquals(400,viewer.write("PUT",path(other)+"/read",request).status());
        fixture.reservation(editor,trip);
        String key=Sql.id();
        assertEquals(200,viewer.write("PUT",read,request,key).status());
        assertEquals(200,viewer.write("PUT",read,request,key).status());
        var page=viewer.get(path(trip));
        assertEquals(1,page.data().get("unreadCount"));
        assertEquals(List.of(true,false),events(page).stream().map(e->e.get("unread")).toList());
        assertEquals(1,editor.get(b).item("trip").get("unreadCount"));
        var latest=Map.of("throughId",events(page).getFirst().get("id"));
        assertEquals(409,viewer.write("PUT",read,latest,key).status());
        assertEquals(200,viewer.write("PUT",read,latest).status());
        assertEquals(200,viewer.write("PUT",read,request).status());
        assertEquals(0,viewer.get(b).item("trip").get("unreadCount"));
        assertEquals(1,admin.get(b).item("trip").get("unreadCount"));
        assertEquals(200,viewer.write("POST",b+"/leave",Map.of("version",1)).status());
        assertEquals(404,viewer.write("PUT",read,request,key).status());
    }

    @Test void memberChangesAreRecordedOnceAndRejoinStartsCaughtUp() throws Exception {
        var admin=fixture.actor(null,null);
        String trip=fixture.trip(admin), b=base(trip);
        var guest=fixture.actor(null,null);
        fixture.reservation(admin,trip);
        var token=admin.write("POST",b+"/invitations",Map.of("role","viewer")).item("invitation").get("token");
        String key=Sql.id();
        for(int i=0;i<2;i++)
            assertEquals(200,guest.write("POST","/api/invitations/accept",Map.of("token",token),key).status());
        assertEquals(0,guest.get(b).item("trip").get("unreadCount"));
        assertEquals(1,admin.get(b).item("trip").get("unreadCount"));
        var role=Map.of("role","editor","version",1);
        assertEquals(200,admin.write("PUT",b+"/members/"+guest.id,role).status());
        assertEquals(409,admin.write("PUT",b+"/members/"+guest.id,role).status());
        assertEquals(1,guest.get(b).item("trip").get("unreadCount"));
        assertEquals(200,admin.write("POST",b+"/remove-member",Map.of("memberId",guest.id,"version",2,"adminVersion",1)).status());
        var removed=events(admin.get(path(trip)));
        assertEquals(List.of("member.removed","member.editor","member.joined","reservation.created"),
            removed.stream().map(e->e.get("eventCode")).toList());
        assertEquals("이전 동행자",object(removed.getFirst(),"subject").get("label"));
        fixture.reservation(admin,trip);
        var fresh=admin.write("POST",b+"/invitations",Map.of("role","viewer")).item("invitation");
        assertEquals(200,guest.write("POST","/api/invitations/accept",Map.of("token",fresh.get("token"))).status());
        assertEquals(0,guest.get(b).item("trip").get("unreadCount"));
        assertEquals(200,admin.write("POST",b+"/admin-transfer",
            Map.of("successorId",guest.id,"adminVersion",1,"successorVersion",4)).status());
        var transfer=events(guest.get(path(trip))).getFirst();
        assertEquals("member.admin",transfer.get("eventCode"));
        assertEquals(true,transfer.get("unread"));
    }

    @Test void keysetTiesInsertionsStrictCursorsAndBounds() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c);for(int i=0;i<6;i++)create(c,trip,Map.of("title","합성 "+i,"type","stay"));
        db.update("UPDATE trip_history SET occurred_at=1700000000000");var first=c.get(path(trip)+"?limit=2");var rows=events(first);assertEquals(2,rows.size());String cursor=(String)first.data().get("nextCursor");
        create(c,trip,Map.of("title","나중 삽입","type","stay"));var ids=new ArrayList<String>();for(var row:rows)ids.add((String)row.get("id"));
        while(cursor!=null) {var next=c.get(path(trip)+"?limit=2&cursor="+cursor);for(var row:events(next))ids.add((String)row.get("id"));cursor=(String)next.data().get("nextCursor");}
        assertEquals(6,ids.size());assertEquals(6,new HashSet<>(ids).size());for(int i=1;i<ids.size();i++)assertTrue(Long.parseLong(ids.get(i-1))>Long.parseLong(ids.get(i)));
        for(String query:List.of("limit=0","limit=51","limit=-1","limit=01","limit=1.0","limit=","limit=1&limit=2","unknown=x","cursor=","cursor=bad","cursor=abc=","cursor=YWJj","cursor="+HistoryService.cursor("other",2,1),"cursor="+HistoryService.cursor(trip,999999999,999999998)))assertEquals(400,c.get(path(trip)+"?"+query).status(),query);
        String other=fixture.trip(c);assertEquals(400,c.get(path(other)+"?cursor="+first.data().get("nextCursor")).status());assertTrue(events(c.get(path(other))).isEmpty());assertNull(c.get(path(other)).data().get("nextCursor"));
    }
    @Test void competingCasReordersAndDeletesKeepExactlyTheWinningHistory() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c);var e=fixture.actor("editor",trip);String id=create(c,trip,Map.of("title","합성","type","stay")),p=base(trip)+"/reservations/"+id;
        try(var pool=Executors.newFixedThreadPool(2)) {
            CountDownLatch start=new CountDownLatch(1);var a=pool.submit(()->{start.await();return c.write("PUT",p,Input.map("title","변경 A","type","stay","version",1));});var b=pool.submit(()->{start.await();return e.write("PUT",p,Input.map("title","변경 B","type","stay","version",1));});start.countDown();assertEquals(Set.of(200,409),Set.of(a.get().status(),b.get().status()));assertEquals(2,count());
            String schedule=base(trip)+"/itinerary";assertEquals(201,c.write("POST",schedule,fixture.plan(1,"2027-01-21","A")).status());String one=entry(c,trip,0);assertEquals(201,c.write("POST",schedule,fixture.plan(2,"2027-01-21","B")).status());String two=entry(c,trip,1);
            CountDownLatch next=new CountDownLatch(1);var r=pool.submit(()->{next.await();return c.write("PUT",schedule+"/order",Input.map("version",3,"day","2027-01-21","ids",List.of(two,one)));});var d=pool.submit(()->{next.await();return e.write("DELETE",schedule+"/"+one,Map.of("version",3));});next.countDown();assertEquals(Set.of(200,409),Set.of(r.get().status(),d.get().status()));assertEquals(5,count());
        }
    }
    @Test void appendCommitBarrierPreventsLateRowsBehindPageCursorAndRollbackDoesNotLeak() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c);create(c,trip,Map.of("title","기존","type","stay"));String id=db.queryForObject("SELECT id FROM reservations WHERE trip_id=?",String.class,trip);
        CountDownLatch inserted=new CountDownLatch(1),release=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var writer=pool.submit(()->mutations.transaction(()->{history.append(trip,c.id,HistoryService.Event.RESERVATION_UPDATED,id,null,null,List.of(HistoryService.Field.IDENTITY));inserted.countDown();try {assertTrue(release.await(2,TimeUnit.SECONDS));}catch(InterruptedException ex){throw new IllegalStateException(ex);}return true;}));
            assertTrue(inserted.await(2,TimeUnit.SECONDS));var reader=pool.submit(()->c.get(path(trip)+"?limit=1"));
            Thread.sleep(100);assertFalse(reader.isDone());release.countDown();assertTrue(writer.get());var result=reader.get();assertEquals(1,events(result).size());assertNotNull(result.data().get("nextCursor"));
            assertEquals(1,events(c.get(path(trip)+"?cursor="+result.data().get("nextCursor"))).size());
        } finally {release.countDown();}
    }
    @Test void simultaneousSameKeyCreationCommitsOneStableEventAndRevokedWriterCannotReplay() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c);var editor=fixture.actor("editor",trip);String p=base(trip)+"/reservations",key=Sql.id();Map<String,Object> body=Map.of("title","합성 동시 재시도","type","stay");
        try(var pool=Executors.newFixedThreadPool(2)) {
            CountDownLatch start=new CountDownLatch(1);var a=pool.submit(()->{start.await();return editor.write("POST",p,body,key);});var b=pool.submit(()->{start.await();return editor.write("POST",p,body,key);});start.countDown();
            var first=a.get();var second=b.get();assertEquals(201,first.status());assertEquals(201,second.status());assertEquals(first.data(),second.data());assertEquals(1,count());
        }
        var before=events(c.get(path(trip)));assertEquals(201,editor.write("POST",p,body,key).status());assertEquals(before,events(c.get(path(trip))));
        assertEquals(200,c.write("PUT",base(trip)+"/members/"+editor.id,Map.of("role","viewer","version",1)).status());
        var downgraded=events(editor.get(path(trip)));
        assertEquals(2,downgraded.size());
        assertEquals("member.viewer",downgraded.getFirst().get("eventCode"));
        assertEquals(before.getFirst().get("id"),downgraded.getLast().get("id"));
        assertEquals(false,downgraded.getLast().get("unread"));
        assertEquals(403,editor.write("POST",p,body,key).status());
        assertEquals(downgraded,events(editor.get(path(trip))));
    }
    @Test void failedReorderAndDeletionHistoryRollBackVersionsOrderAndTombstone() throws Exception {
        var c=fixture.actor(null,null);String trip=fixture.trip(c),p=base(trip)+"/itinerary";
        assertEquals(201,c.write("POST",p,fixture.plan(1,"2027-01-21","A")).status());String a=entry(c,trip,0);assertEquals(201,c.write("POST",p,fixture.plan(2,"2027-01-21","B")).status());String b=entry(c,trip,1);
        var before=c.get(p).data();
        db.execute("ALTER TABLE trip_history ADD CONSTRAINT synthetic_history_failure CHECK(event_code NOT IN ('itinerary.reordered','itinerary.deleted'))");
        try {
            assertEquals(500,c.write("PUT",p+"/order",Input.map("version",3,"day","2027-01-21","ids",List.of(b,a))).status());assertEquals(before,c.get(p).data());
            assertEquals(500,c.write("DELETE",p+"/"+a,Map.of("version",3)).status());assertEquals(before,c.get(p).data());assertEquals(2,count());
        } finally {db.execute("ALTER TABLE trip_history DROP CONSTRAINT synthetic_history_failure");}
        assertEquals(200,c.write("DELETE",p+"/"+a,Map.of("version",3)).status());assertEquals(3,count());
    }
    @Test void v6MigrationIsForwardOnlyNoBackfillAndCrossTripReferencesFail() throws Exception {
        String schema="history_migration_"+UUID.randomUUID().toString().replace("-","");
        try {
            var config=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource()).schemas(schema).defaultSchema(schema).locations("classpath:db/migration");config.target("6").load().migrate();
            db.update("INSERT INTO "+schema+".users VALUES('u','synthetic','합성','dummy')");db.update("INSERT INTO "+schema+".trips(id,name,destination,created_at) VALUES('t','합성','합성',0),('other','합성','합성',0)");
            db.update("INSERT INTO "+schema+".reservations(id,trip_id,title,type,booking_status,payment_status,created_at) VALUES('r','t','합성','stay','pending','unpaid',0)");config.target("11").load().migrate();
            db.update("INSERT INTO "+schema+".memberships(trip_id,user_id,role) VALUES('t','u','admin')");
            db.update("INSERT INTO "+schema+".trip_history(trip_id,occurred_at,event_code,reservation_id,field_groups) VALUES('t',0,'reservation.created','r','{}')");
            config.target("12").load().migrate();
            config.target("latest").load().migrate();
            assertEquals(1,db.queryForObject("SELECT count(*) FROM "+schema+".reservations WHERE cancel_by_local IS NULL AND cancel_by_zone IS NULL",Integer.class));
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->
                db.update("UPDATE "+schema+".reservations SET cancel_by_zone='Asia/Seoul'"));
            assertEquals(1L,db.queryForObject("SELECT read_through FROM "+schema+".memberships",Long.class));
            assertEquals(1,db.queryForObject("SELECT count(*) FROM "+schema+".trip_history",Integer.class));assertEquals(1L,db.queryForObject("SELECT version FROM "+schema+".reservations",Long.class));
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->db.update("INSERT INTO "+schema+".trip_history(trip_id,actor_id,occurred_at,event_code,reservation_id,field_groups) VALUES('other','u',0,'reservation.created','r','{}')"));
            config.load().validate();config.load().migrate();assertEquals(1,db.queryForObject("SELECT count(*) FROM "+schema+".trip_history",Integer.class));
        } finally {db.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");}
    }
}
