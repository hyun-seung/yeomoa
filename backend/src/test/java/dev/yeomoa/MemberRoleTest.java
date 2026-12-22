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
    Map<String,Object> transfer(String id,long admin,long successor) {
        return Map.of("successorId",id,"adminVersion",admin,"successorVersion",successor);
    }

    @Test void transferPreservesAccessAndNeverRevivesOldInvitationsOrRepeatsOnRetry() throws Exception {
        var a=fixture.actor(null,null);
        String t=fixture.trip(a), other=fixture.trip(a), path=base(t)+"/admin-transfer", key=Sql.id();
        var b=fixture.actor("viewer",t);
        var guest=fixture.actor(null,null);
        assertEquals(true,a.get("/api/session").item("features").get("adminTransfer"));
        var invite=a.write("POST",base(t)+"/invitations",Map.of("role","editor")).item("invitation");
        var request=transfer(b.id,1,1);
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(true);
        assertEquals(500,a.write("POST",path,request,key).status());
        var replay=a.write("POST",path,request,key);
        assertEquals(200,replay.status());
        assertEquals(Map.of("transferred",true),replay.data());
        assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElse(""));
        assertEquals("admin",b.get(base(t)).item("trip").get("role"));
        assertEquals("editor",a.get(base(t)).item("trip").get("role"));
        assertEquals("admin",a.get(base(other)).item("trip").get("role"));
        assertEquals(201,a.write("POST",base(t)+"/tasks",fixture.taskBody).status());
        assertEquals(403,a.get(base(t)+"/invitations").status());
        assertEquals(403,a.write("POST",path,request).status());
        assertEquals(409,a.write("POST",path,transfer(b.id,2,1),key).status());
        assertEquals(List.of(),b.get(base(t)+"/invitations").data().get("invitations"));
        assertEquals(200,b.write("POST",path,transfer(a.id,2,2)).status());
        assertEquals(410,guest.write("POST","/api/invitations/accept",Map.of("token",invite.get("token"))).status());
        assertEquals(200,a.write("POST",path,request,key).status());
        assertEquals(409,a.write("POST",path,transfer(b.id,1,3)).status());
        assertEquals("admin",a.get(base(t)).item("trip").get("role"));
        for(var row:members(a,t)) assertEquals(3,row.get("version"));
    }

    @Test void transferRejectsOutsidersStaleAndInactiveTargetsWithoutChangingRolesOrLinks() throws Exception {
        var a=fixture.actor(null,null);
        String t=fixture.trip(a), path=base(t)+"/admin-transfer";
        var editor=fixture.actor("editor",t);
        var viewer=fixture.actor("viewer",t);
        var outsider=fixture.actor(null,null);
        var request=transfer(editor.id,1,1);
        assertEquals(201,a.write("POST",base(t)+"/invitations",Map.of("role","editor")).status());
        assertEquals(403,a.call("POST",path,request,Sql.id(),Map.of("X-CSRF-Token",auth.token())).status());
        assertEquals(404,outsider.write("POST",path,request).status());
        assertEquals(403,viewer.write("POST",path,request).status());
        assertEquals(403,editor.write("POST",path,request).status());
        assertEquals(404,a.write("POST",path,transfer(outsider.id,1,1)).status());
        assertEquals(400,a.write("POST",path,transfer(a.id,1,1)).status());
        assertEquals(400,a.write("POST",path,Map.of("successorId",editor.id)).status());
        assertEquals(409,a.write("POST",path,transfer(editor.id,1,2)).status());
        db.update("UPDATE memberships SET departed=true WHERE trip_id=? AND user_id=?",t,viewer.id);
        assertEquals(404,a.write("POST",path,transfer(viewer.id,1,1)).status());
        assertEquals(1,((List<?>)a.get(base(t)+"/invitations").data().get("invitations")).size());
        for(var row:members(a,t))assertEquals(1,row.get("version"));
        assertEquals("editor",editor.get(base(t)).item("trip").get("role"));
    }

    @Test void competingTransfersOnlyPromoteOneMember() throws Exception {
        var a=fixture.actor(null,null);
        String t=fixture.trip(a), path=base(t)+"/admin-transfer";
        var b=fixture.actor("viewer",t);
        var c=fixture.actor("editor",t);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var gate=new CountDownLatch(1);
            var first=pool.submit(()->{gate.await();return a.write("POST",path,transfer(b.id,1,1)).status();});
            var second=pool.submit(()->{gate.await();return a.write("POST",path,transfer(c.id,1,1)).status();});
            gate.countDown();
            var statuses=List.of(first.get(),second.get());
            assertEquals(1,Collections.frequency(statuses,200));
            assertTrue(statuses.contains(403)||statuses.contains(409),statuses.toString());
        }
        assertEquals(1,members(a,t).stream().filter(row->row.get("role").equals("admin")).count());
        assertEquals("editor",a.get(base(t)).item("trip").get("role"));
    }

    @Test void busyInvitationDefersTransferAndSameKeyCanRetry() throws Exception {
        var a=fixture.actor(null,null);
        String t=fixture.trip(a),path=base(t)+"/admin-transfer",key=Sql.id();
        var request=transfer(fixture.actor("editor",t).id,1,1);
        assertEquals(201,a.write("POST",base(t)+"/invitations",Map.of("role","viewer")).status());
        try(var connection=db.getDataSource().getConnection()) {
            connection.setAutoCommit(false);
            try(var lock=connection.prepareStatement("SELECT id FROM invitations WHERE trip_id=? FOR UPDATE")) {
                lock.setString(1,t);
                try(var rows=lock.executeQuery()) {
                    assertTrue(rows.next());
                    var response=a.write("POST",path,request,key);
                    assertEquals(409,response.status());
                    assertEquals("TRANSFER_BUSY",response.item("error").get("code"));
                }
            } finally { connection.rollback(); }
        }
        assertEquals(200,a.write("POST",path,request,key).status());
    }
    private Map<String,Object> removal(String target,long version) {
        return Map.of("memberId",target,"version",version,"adminVersion",1);
    }

    @Test void onlyAdminsMayRemoveAndVersionConflictsKeepMembership() throws Exception {
        var admin=fixture.actor(null,null);
        String trip=fixture.trip(admin), path=base(trip)+"/remove-member";
        var editor=fixture.actor("editor",trip);
        var other=fixture.actor(null,null);
        var request=removal(editor.id,1);
        assertEquals(true,admin.get("/api/session").item("features").get("memberExit"));
        assertEquals(403,admin.write("POST",base(trip)+"/leave",Map.of("version",1)).status());
        assertEquals(403,admin.write("POST",path,removal(admin.id,1)).status());
        assertEquals(403,editor.write("POST",path,removal(admin.id,1)).status());
        assertEquals(404,other.write("POST",path,request).status());
        assertEquals(404,admin.write("POST",path,removal(other.id,1)).status());
        assertEquals(403,admin.call("POST",path,request,Sql.id(),Map.of("X-CSRF-Token","bad")).status());
        assertEquals(400,admin.write("POST",path,request,null).status());
        assertEquals(409,admin.write("POST",path,Map.of("memberId",editor.id,"version",1,"adminVersion",2)).status());
        assertEquals(200,admin.write("PUT",path(trip,editor.id),change("viewer",1)).status());
        assertEquals(409,admin.write("POST",path,request).status());
        assertEquals(409,editor.write("POST",base(trip)+"/leave",Map.of("version",1)).status());
        assertEquals(2,editor.get(base(trip)+"/members").data().get("selfVersion"));
        assertEquals(2,members(editor,trip).size());
    }

    @Test void removalBlocksAllReadsAndOldLinksButPreservesHistoryOnFreshRejoin() throws Exception {
        var admin=fixture.actor(null,null);
        String trip=fixture.trip(admin), b=base(trip), remove=b+"/remove-member", accept="/api/invitations/accept";
        var editor=fixture.actor("editor",trip);
        String own=fixture.trip(editor);
        String task=admin.write("POST",b+"/tasks",ApiIntegrationTest.with(fixture.taskBody,"assigneeId",editor.id)).id("task");
        var privateBody=ApiIntegrationTest.with(fixture.taskBody,"scope","private");
        String key=Sql.id();
        String personal=editor.write("POST",b+"/tasks",privateBody,key).id("task");
        var mark=Input.map("visited",true,"sourceKey","destination","revision","1","version",0,"region","42");
        assertEquals(200,editor.write("PUT",b+"/atlas",mark).status());
        String files=fixture.path(trip,fixture.reservation(editor,trip));
        byte[] pixel=Files.readAllBytes(Path.of("/fixtures/pixel.png"));
        String file=files+"/"+editor.upload(files,pixel,Sql.id(),"image/png","shared.png").id("attachment")+"/content";
        var old=admin.write("POST",b+"/invitations",Map.of("role","editor")).item("invitation");
        var request=removal(editor.id,1);
        String removeKey=Sql.id();
        assertEquals(200,admin.write("POST",remove,request,removeKey).status());
        assertEquals(200,admin.write("POST",remove,request,removeKey).status());
        for (String path:List.of(b,b+"/members",b+"/tasks",b+"/places",b+"/itinerary",b+"/atlas",
                b+"/expenses",b+"/reservations",b+"/history",file))
            assertEquals(404,editor.get(path).status(),path);
        assertEquals(404,editor.write("POST",b+"/tasks",privateBody,key).status());
        assertEquals(200,editor.get(base(own)).status());
        assertEquals(List.of(),editor.get("/api/atlas").data().get("marks"));
        assertNull(admin.get(b+"/tasks/"+task).item("task").get("assigneeId"));
        assertEquals(404,admin.get(b+"/tasks/"+personal).status());
        assertEquals(200,admin.get(file).status());
        assertEquals(410,editor.write("POST",accept,Map.of("token",old.get("token"))).status());
        var guest=fixture.actor(null,null);
        assertEquals(200,guest.write("POST",accept,Map.of("token",old.get("token"))).status());
        var fresh=admin.write("POST",b+"/invitations",Map.of("role","viewer")).item("invitation");
        assertEquals(200,editor.write("POST",accept,Map.of("token",fresh.get("token"))).status());
        assertEquals("viewer",editor.get(b).item("trip").get("role"));
        assertEquals(200,editor.get(b+"/tasks/"+personal).status());
        assertEquals(1,((List<?>)editor.get("/api/atlas").data().get("marks")).size());
        assertEquals(409,admin.write("POST",remove,request).status());
        assertEquals(200,admin.write("POST",remove,request,removeKey).status());
        assertEquals(3,editor.get(b+"/members").data().get("selfVersion"));
    }

    @Test void leavingRetriesAreActorScopedAndDoNotUndoRejoining() throws Exception {
        var a=fixture.actor(null,null);
        String trip=fixture.trip(a), b=base(trip), invite=b+"/invitations", accept="/api/invitations/accept";
        var viewer=fixture.actor(null,null);
        var token=a.write("POST",invite,Map.of("role","viewer")).item("invitation").get("token");
        String joinKey=Sql.id(), leaveKey=Sql.id();
        assertEquals(200,viewer.write("POST",accept,Map.of("token",token),joinKey).status());
        var request=Map.of("version",1);
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(true);
        assertEquals(500,viewer.write("POST",b+"/leave",request,leaveKey).status());
        assertEquals(Map.of("left",true),viewer.write("POST",b+"/leave",request,leaveKey).data());
        assertEquals(404,viewer.write("POST",accept,Map.of("token",token),joinKey).status());
        assertEquals(404,viewer.get(b).status());
        var fresh=a.write("POST",invite,Map.of("role","editor")).item("invitation");
        assertEquals(200,viewer.write("POST",accept,Map.of("token",fresh.get("token"))).status());
        assertEquals(200,viewer.write("POST",b+"/leave",request,leaveKey).status());
        assertEquals(409,viewer.write("POST",b+"/leave",request).status());
        assertEquals("editor",viewer.get(b).item("trip").get("role"));
        assertEquals(200,viewer.write("POST",b+"/leave",Map.of("version",3)).status());
    }

    @Test void leaveReceiptSurvivesTripDeletionWithoutRestoringAccess() throws Exception {
        var admin=fixture.actor(null,null);
        String trip=fixture.trip(admin), b=base(trip), key=Sql.id();
        var viewer=fixture.actor("viewer",trip);
        var request=Map.of("version",1);
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(true);
        assertEquals(500,viewer.write("POST",b+"/leave",request,key).status());
        assertEquals(200,admin.write("DELETE",b,Map.of("name",fixture.tripBody.get("name"),"version",1)).status());

        var retry=viewer.write("POST",b+"/leave",request,key);
        assertEquals(200,retry.status());
        assertEquals(Map.of("left",true),retry.data());
        assertEquals(409,viewer.write("POST",b+"/leave",Map.of("version",2),key).status());
        assertEquals(404,viewer.write("POST",b+"/leave",request).status());
        assertEquals(404,viewer.get(b).status());
    }

    @Test void concurrentTransferAndExitCannotLeaveTripWithoutAdmin() throws Exception {
        var a=fixture.actor(null,null);
        String trip=fixture.trip(a), b=base(trip);
        var target=fixture.actor("editor",trip);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var gate=new CountDownLatch(1);
            var first=pool.submit(()->{gate.await();return a.write("POST",b+"/admin-transfer",transfer(target.id,1,1)).status();});
            var second=pool.submit(()->{gate.await();return target.write("POST",b+"/leave",Map.of("version",1)).status();});
            gate.countDown();
            var results=List.of(first.get(),second.get());
            assertEquals(1,Collections.frequency(results,200),results.toString());
            assertTrue(results.stream().allMatch(r->Set.of(200,403,404,409).contains(r)),results.toString());
        }
        assertEquals(1,members(a,trip).stream().filter(m->m.get("role").equals("admin")).count());
    }
}
