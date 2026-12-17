package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(classes={YeomoaApplication.class,ApiIntegrationTest.CommitFaultConfiguration.class},webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"yeomoa.storage.min-free-bytes=0"})
class MemberRoleTest {
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired AuthenticationService auth;
    ApiIntegrationTest fixture;
    @BeforeEach void reset() {
        if(!System.getenv("YEOMOA_JDBC_URL").endsWith("/yeomoa_test") || !System.getenv("YEOMOA_NAMESPACE").endsWith("-test"))throw new IllegalStateException("Dedicated synthetic target required");
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(false);
        db.execute("TRUNCATE users,trips CASCADE");
        fixture=new ApiIntegrationTest();fixture.port=port;fixture.db=db;fixture.auth=auth;
    }
    String base(String trip) {return "/api/trips/"+trip;}
    String path(String trip,String target) {return base(trip)+"/members/"+target;}
    Map<String,Object> change(String role,long version) {return Map.of("role",role,"version",version);}
    @SuppressWarnings("unchecked") List<Map<String,Object>> members(ApiIntegrationTest.Client c,String trip) throws Exception {
        var result=c.get(base(trip)+"/members");assertEquals(200,result.status());return (List<Map<String,Object>>)result.data().get("members");
    }
    @Test void onlyCurrentAdminCanChangeExistingOtherNonadminAndMetadataIsPrivate() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin);var editor=fixture.actor("editor",trip);var viewer=fixture.actor("viewer",trip);var outsider=fixture.actor(null,null);
        var otherAdmin=fixture.actor("admin",trip);String otherTrip=fixture.trip(outsider);
        assertEquals(true,admin.get("/api/session").item("features").get("memberRoles"));
        for(var row:members(admin,trip))assertEquals(Set.of("id","displayName","role","version"),row.keySet());
        for(var row:members(editor,trip))assertEquals(Set.of("id","displayName","role"),row.keySet());
        for(var c:List.of(editor,viewer))assertEquals(403,c.write("PUT",path(trip,editor.id),change("viewer",1)).status());
        assertEquals(404,outsider.write("PUT",path(trip,editor.id),change("viewer",1)).status());
        assertEquals(404,outsider.write("PUT",path(otherTrip,editor.id),change("viewer",1)).status());
        assertEquals(403,admin.write("PUT",path(trip,admin.id),change("viewer",1)).status());
        assertEquals(404,admin.write("PUT",path(trip,otherAdmin.id),change("viewer",1)).status());
        assertEquals(404,admin.write("PUT",path(trip,outsider.id),change("viewer",1)).status());
        for(Object role:List.of("admin","removed","EDITOR",12))assertEquals(400,admin.write("PUT",path(trip,editor.id),Map.of("role",role,"version",1)).status());
        for(Object version:List.of(0,-1,1.5,"1"))assertEquals(400,admin.write("PUT",path(trip,editor.id),Map.of("role","viewer","version",version)).status());
        assertEquals(400,admin.write("PUT",path(trip,editor.id),Map.of("role","viewer","version",1,"tripId",otherTrip)).status());
        assertEquals(400,admin.write("PUT",path(trip,editor.id),Map.of("role","viewer")).status());
        assertEquals(404,admin.write("DELETE",path(trip,editor.id),Map.of("version",1)).status());
        for(var headers:List.of(Map.of("Origin","https://foreign.invalid"),Map.of("X-CSRF-Token","wrong")))assertEquals(403,admin.call("PUT",path(trip,editor.id),change("viewer",1),Sql.id(),headers).status());
        assertEquals(200,admin.write("PUT",path(trip,editor.id),change("viewer",1)).status());
        assertEquals("admin",outsider.get(base(otherTrip)).item("trip").get("role"));
        assertEquals(1L,db.queryForObject("SELECT version FROM memberships WHERE trip_id=? AND user_id=?",Long.class,otherTrip,outsider.id));
    }
    @Test void staleSessionsLoseAllWritesAndReplaysKeepReadsPrivacyAssignmentsAndOtherTrips() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin),b=base(trip);var editor=fixture.actor("editor",trip);String ownTrip=fixture.trip(editor);
        String pending=(String)admin.write("POST",b+"/invitations",Map.of("role","editor")).item("invitation").get("id");
        String task=admin.write("POST",b+"/tasks",ApiIntegrationTest.with(fixture.taskBody,"assigneeId",editor.id)).id("task");
        String privateTask=admin.write("POST",b+"/tasks",ApiIntegrationTest.with(fixture.taskBody,"scope","private","assigneeId",editor.id)).id("task");
        String reservation=fixture.reservation(editor,trip),files=fixture.path(trip,reservation);
        String uploadKey=Sql.id();byte[] original=Files.readAllBytes(Path.of("/fixtures/pixel.png"));
        String attachment=editor.upload(files,original,uploadKey,"image/png","synthetic.png").id("attachment");
        var bodies=List.of(ApiIntegrationTest.with(fixture.tripBody,"version",1),fixture.taskBody,Map.<String,Object>of("title","합성","type","stay"),Map.<String,Object>of("name","합성 장소"),fixture.plan(1,"2027-01-21","합성 일정"));
        var methods=List.of("PUT","POST","POST","POST","POST");var paths=List.of(b,b+"/tasks",b+"/reservations",b+"/places",b+"/itinerary");var keys=new ArrayList<String>();
        for(int n=0;n<paths.size();n++){String key=Sql.id();keys.add(key);assertTrue(editor.write(methods.get(n),paths.get(n),bodies.get(n),key).status()<300);}
        assertEquals(200,admin.write("PUT",path(trip,editor.id),change("viewer",1)).status());
        assertEquals("viewer",editor.get(b).item("trip").get("role"));
        for(int n=0;n<paths.size();n++)for(String key:List.of(keys.get(n),Sql.id()))assertEquals(403,editor.write(methods.get(n),paths.get(n),bodies.get(n),key).status());
        for(String p:List.of(b,b+"/tasks",b+"/reservations",b+"/places",b+"/itinerary",files,files+"/"+attachment+"/content"))assertEquals(200,editor.get(p).status());
        assertEquals(403,editor.upload(files,Files.readAllBytes(Path.of("/fixtures/pixel.png")),Sql.id(),"image/png","synthetic.png").status());
        assertEquals(403,editor.upload(files,original,uploadKey,"image/png","synthetic.png").status());
        assertEquals(403,editor.write("DELETE",files+"/"+attachment,Map.of("version",1)).status());
        assertEquals(404,editor.get(b+"/tasks/"+privateTask).status());
        assertEquals(editor.id,admin.get(b+"/tasks/"+task).item("task").get("assigneeId"));
        assertEquals(pending,((List<?>)admin.get(b+"/invitations").data().get("invitations")).stream().map(x->((Map<?,?>)x).get("id")).findFirst().orElseThrow());
        assertEquals(201,editor.write("POST",base(ownTrip)+"/tasks",fixture.taskBody).status());
        assertEquals(200,admin.write("PUT",path(trip,editor.id),change("editor",2)).status());
        assertEquals(201,editor.write("POST",b+"/tasks",fixture.taskBody).status());
        assertEquals(403,editor.write("PUT",path(trip,admin.id),change("viewer",1)).status());
    }
    @Test void membershipCasSurvivesReversalAndCompetingSameVersionWhileTargetsAreIndependent() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin);var target=fixture.actor("editor",trip);var other=fixture.actor("editor",trip);var secondAdmin=fixture.actor("admin",trip);
        try(var pool=Executors.newFixedThreadPool(2)) {
            CountDownLatch start=new CountDownLatch(1);
            var a=pool.submit(()->{start.await();return admin.write("PUT",path(trip,target.id),change("viewer",1));});
            var b=pool.submit(()->{start.await();return secondAdmin.write("PUT",path(trip,target.id),change("viewer",1));});start.countDown();
            assertEquals(Set.of(200,409),Set.of(a.get().status(),b.get().status()));
            assertEquals(200,admin.write("PUT",path(trip,target.id),change("editor",2)).status());
            assertEquals(409,secondAdmin.write("PUT",path(trip,target.id),change("viewer",1)).status());
            CountDownLatch next=new CountDownLatch(1);
            var c=pool.submit(()->{next.await();return admin.write("PUT",path(trip,target.id),change("viewer",3));});
            var d=pool.submit(()->{next.await();return secondAdmin.write("PUT",path(trip,other.id),change("viewer",1));});next.countDown();
            assertEquals(200,c.get().status());assertEquals(200,d.get().status());
        }
        assertEquals(4L,db.queryForObject("SELECT version FROM memberships WHERE trip_id=? AND user_id=?",Long.class,trip,target.id));
        assertEquals(2L,db.queryForObject("SELECT version FROM memberships WHERE trip_id=? AND user_id=?",Long.class,trip,other.id));
    }
    @Test void lostAcknowledgementReplayReturnsCurrentStateWithoutWritingAndRechecksAuthority() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin);var target=fixture.actor("editor",trip);String p=path(trip,target.id),key=Sql.id();
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(true);assertEquals(500,admin.write("PUT",p,change("viewer",1),key).status());
        var replay=admin.write("PUT",p,change("viewer",1),key);assertEquals(200,replay.status());assertEquals(2,replay.item("member").get("version"));
        assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElse(""));
        assertEquals(200,admin.write("PUT",p,change("editor",2)).status());
        replay=admin.write("PUT",p,change("viewer",1),key);assertEquals("editor",replay.item("member").get("role"));assertEquals(3,replay.item("member").get("version"));
        assertEquals(409,admin.write("PUT",p,change("editor",1),key).status());
        assertEquals(403,admin.call("PUT",p,change("viewer",1),key,Map.of("Origin","https://foreign.invalid")).status());
        assertEquals(403,admin.call("PUT",p,change("viewer",1),key,Map.of("X-CSRF-Token","wrong")).status());
        db.update("UPDATE memberships SET role='viewer',version=version+1 WHERE trip_id=? AND user_id=?",trip,admin.id);
        var denied=admin.write("PUT",p,change("viewer",1),key);assertEquals(403,denied.status());assertFalse(denied.data().containsKey("member"));
        assertEquals(3L,db.queryForObject("SELECT version FROM memberships WHERE trip_id=? AND user_id=?",Long.class,trip,target.id));
    }
    @Test void acceptedInvitationReplayCannotRestoreOrMisstateRoleAfterChange() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin);var target=fixture.actor(null,null);
        var invite=admin.write("POST",base(trip)+"/invitations",Map.of("role","editor")).item("invitation");
        String key=Sql.id();Map<String,Object> body=Map.of("token",invite.get("token"));
        assertEquals(200,target.write("POST","/api/invitations/accept",body,key).status());
        assertEquals(200,admin.write("PUT",path(trip,target.id),change("viewer",1)).status());
        db.update("UPDATE invitations SET expires_at=0 WHERE id=?",invite.get("id"));
        var replay=target.write("POST","/api/invitations/accept",body,key);assertEquals(200,replay.status());assertEquals("viewer",replay.data().get("role"));
        assertEquals(409,target.write("POST","/api/invitations/accept",body).status());
        assertEquals("viewer",target.get(base(trip)).item("trip").get("role"));
    }
    @Test void v5UpgradePreservesMembershipAndReceiptsWithDefaultThenValidatesRestart() {
        String schema="member_upgrade_"+Sql.id().replace("-","");
        try {
            var config=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource()).schemas(schema).defaultSchema(schema).locations("classpath:db/migration");config.target("5").load().migrate();
            db.update("INSERT INTO "+schema+".users VALUES('u','synthetic','합성','dummy')");db.update("INSERT INTO "+schema+".trips(id,name,destination,created_at) VALUES('t','합성','합성',0)");
            db.update("INSERT INTO "+schema+".memberships VALUES('t','u','admin')");
            db.update("INSERT INTO "+schema+".idempotency VALUES('u','synthetic-key-1234',?,200,'preserved','membership','t')","0".repeat(64));
            config.target("latest").load().migrate();assertEquals(1L,db.queryForObject("SELECT version FROM "+schema+".memberships",Long.class));
            db.update("UPDATE "+schema+".memberships SET version=3");config.load().validate();config.load().migrate();
            assertEquals(3L,db.queryForObject("SELECT version FROM "+schema+".memberships",Long.class));assertEquals("preserved",db.queryForObject("SELECT response_text FROM "+schema+".idempotency",String.class));
        } finally {db.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");}
    }
}
