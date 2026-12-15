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
class InvitationManagementTest {
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired AuthenticationService auth;
    ApiIntegrationTest fixture;
    @BeforeEach void reset() {
        if(!System.getenv("YEOMOA_JDBC_URL").endsWith("/yeomoa_test") || !System.getenv("YEOMOA_NAMESPACE").endsWith("-test"))throw new IllegalStateException("Dedicated synthetic test target required");
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(false);
        db.execute("TRUNCATE users,trips CASCADE");
        fixture=new ApiIntegrationTest();fixture.port=port;fixture.db=db;fixture.auth=auth;
    }
    String base(String trip) {return "/api/trips/"+trip+"/invitations";}
    Map<String,Object> create(ApiIntegrationTest.Client c,String trip) throws Exception {
        var result=c.write("POST",base(trip),Map.of("role","editor"));assertEquals(201,result.status());return result.item("invitation");
    }
    @SuppressWarnings("unchecked") List<Map<String,Object>> list(ApiIntegrationTest.Client c,String trip) throws Exception {
        var result=c.get(base(trip));assertEquals(200,result.status());assertEquals("no-store",result.headers().firstValue("cache-control").orElse(""));return (List<Map<String,Object>>)result.data().get("invitations");
    }
    @Test void safeStableReferencesAndOnlyUsableListWithRoleBoundaries() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin);var editor=fixture.actor("editor",trip);var viewer=fixture.actor("viewer",trip);var outsider=fixture.actor(null,null);
        var a=create(admin,trip);var b=create(admin,trip);assertNotEquals(a.get("id"),b.get("id"));
        db.update("UPDATE invitations SET expires_at=? WHERE trip_id=?",a.get("expiresAt"),trip);
        var rows=list(admin,trip);assertEquals(2,rows.size());assertEquals(rows,list(admin,trip));
        assertEquals(Set.of(a.get("id"),b.get("id")),new HashSet<>(rows.stream().map(r->r.get("id")).toList()));
        for(var row:rows)assertEquals(Set.of("id","role","expiresAt","version"),row.keySet());
        String text=MutationService.json(rows);for(var i:List.of(a,b)){assertFalse(text.contains((String)i.get("token")));assertFalse(text.contains(AuthenticationService.digest((String)i.get("token"))));}
        assertEquals(true,admin.get("/api/session").item("features").get("invitationManagement"));
        for(var denied:List.of(editor,viewer)) {
            assertEquals(403,denied.get(base(trip)).status());assertEquals(403,denied.write("POST",base(trip),Map.of("role","editor")).status());
            assertEquals(403,denied.write("DELETE",base(trip)+"/"+a.get("id"),Map.of("version",1)).status());
        }
        assertEquals(404,outsider.get(base(trip)).status());assertEquals(404,outsider.write("DELETE",base(trip)+"/"+a.get("id"),Map.of("version",1)).status());
        assertEquals(404,outsider.write("DELETE",base(fixture.trip(outsider))+"/"+a.get("id"),Map.of("version",1)).status());
        assertEquals(401,fixture.new Client().get(base(trip)).status());
        for(String method:List.of("POST","DELETE")) {
            String path=base(trip)+(method.equals("DELETE")?"/"+a.get("id"):"");Object body=method.equals("DELETE")?Map.of("version",1):Map.of("role","editor");
            for(var headers:List.of(Map.of("Origin","https://foreign.invalid"),Map.of("Origin",""),Map.of("X-CSRF-Token","wrong"),Map.of("Sec-Fetch-Site","cross-site")))assertEquals(403,admin.call(method,path,body,Sql.id(),headers).status());
        }
        db.update("UPDATE invitations SET expires_at=0 WHERE id=?",a.get("id"));
        assertEquals(List.of(b.get("id")),list(admin,trip).stream().map(r->r.get("id")).toList());
        assertEquals(410,outsider.write("POST","/api/invitations/accept",Map.of("token",a.get("token"))).status());
    }
    @Test void revokeCasReplayLostAcknowledgementAndCurrentAuthorization() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin),key=Sql.id();var otherAdmin=fixture.actor("admin",trip);var guest=fixture.actor(null,null);
        var a=create(admin,trip);var b=create(admin,trip);String path=base(trip)+"/"+a.get("id");
        assertEquals(400,admin.write("DELETE",path,Map.of()).status());assertEquals(400,admin.write("DELETE",path,Map.of("version",1,"token",a.get("token"))).status());
        assertEquals(409,admin.write("DELETE",path,Map.of("version",2)).status());
        ApiIntegrationTest.CommitFaults.acknowledgementLost.set(true);
        assertEquals(500,admin.write("DELETE",path,Map.of("version",1),key).status());
        var replay=admin.write("DELETE",path,Map.of("version",1),key);assertEquals(200,replay.status());assertEquals("true",replay.headers().firstValue("Idempotency-Replayed").orElse(""));
        assertEquals(Set.of("id","version","revoked"),replay.item("invitation").keySet());assertEquals(true,replay.item("invitation").get("revoked"));assertEquals(2,((Number)replay.item("invitation").get("version")).intValue());
        assertEquals(409,admin.write("DELETE",path,Map.of("version",2),key).status());assertEquals(409,otherAdmin.write("DELETE",path,Map.of("version",1)).status());
        assertEquals(403,admin.call("DELETE",path,Map.of("version",1),key,Map.of("Origin","https://foreign.invalid")).status());
        assertEquals(403,admin.call("DELETE",path,Map.of("version",1),key,Map.of("X-CSRF-Token","wrong")).status());
        assertEquals(410,guest.write("POST","/api/invitations/accept",Map.of("token",a.get("token"))).status());assertEquals(1,list(admin,trip).size());assertEquals(b.get("id"),list(admin,trip).getFirst().get("id"));
        assertEquals(2,db.queryForObject("SELECT count(*) FROM memberships WHERE trip_id=?",Integer.class,trip));
        db.update("UPDATE memberships SET role='editor' WHERE trip_id=? AND user_id=?",trip,admin.id);assertEquals(403,admin.write("DELETE",path,Map.of("version",1),key).status());
        db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",trip,admin.id);assertEquals(404,admin.write("DELETE",path,Map.of("version",1),key).status());
        assertEquals(0,list(otherAdmin,trip).size()); // The remaining invitation's creator lost admin rights.
    }
    @Test void creationReceiptsIncludingLegacyNeverRediscloseInactiveLinksAndAcceptReplaySurvivesExpiry() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin),key=Sql.id();Object body=Map.of("role","viewer");
        var initial=admin.write("POST",base(trip),body,key);var invite=initial.item("invitation");String token=(String)invite.get("token"),id=(String)invite.get("id");
        // This is the exact old/imported receipt shape; schema defaults identify the row safely.
        String legacy=MutationService.json(Map.of("invitation",Input.map("token",token,"role","viewer","expiresAt",invite.get("expiresAt"))));
        db.update("UPDATE idempotency SET response_text=? WHERE actor_id=? AND key=?",legacy,admin.id,key);
        var replay=admin.write("POST",base(trip),body,key);assertEquals(201,replay.status());assertEquals(id,replay.id("invitation"));
        db.update("UPDATE memberships SET role='editor' WHERE trip_id=? AND user_id=?",trip,admin.id);assertEquals(403,admin.write("POST",base(trip),body,key).status());db.update("UPDATE memberships SET role='admin' WHERE trip_id=? AND user_id=?",trip,admin.id);
        var guest=fixture.actor(null,null);String acceptKey=Sql.id();assertEquals(200,guest.write("POST","/api/invitations/accept",Map.of("token",token),acceptKey).status());
        assertEquals(410,admin.write("POST",base(trip),body,key).status());assertTrue(list(admin,trip).isEmpty());assertEquals(409,admin.write("DELETE",base(trip)+"/"+id,Map.of("version",1)).status());
        db.update("UPDATE invitations SET expires_at=0 WHERE id=?",id);assertEquals(200,guest.write("POST","/api/invitations/accept",Map.of("token",token),acceptKey).status());
        assertEquals(409,guest.write("POST","/api/invitations/accept",Map.of("token",token)).status());
        db.update("DELETE FROM memberships WHERE trip_id=? AND user_id=?",trip,guest.id);assertEquals(404,guest.write("POST","/api/invitations/accept",Map.of("token",token),acceptKey).status());
        String revokeCreateKey=Sql.id();var revoked=admin.write("POST",base(trip),body,revokeCreateKey).item("invitation");assertEquals(200,admin.write("DELETE",base(trip)+"/"+revoked.get("id"),Map.of("version",1)).status());
        assertEquals(410,admin.write("POST",base(trip),body,revokeCreateKey).status());assertEquals(2,db.queryForObject("SELECT count(*) FROM invitations WHERE trip_id=?",Integer.class,trip));
        String expiredKey=Sql.id();var expired=admin.write("POST",base(trip),body,expiredKey).item("invitation");
        db.update("UPDATE invitations SET expires_at=0 WHERE id=?",expired.get("id"));assertEquals(410,admin.write("POST",base(trip),body,expiredKey).status());
    }
    @Test void simultaneousAcceptRevokeAndDoubleRevokeHaveOneWinner() throws Exception {
        var admin=fixture.actor(null,null);String trip=fixture.trip(admin);var second=fixture.actor("admin",trip);
        try(var pool=Executors.newFixedThreadPool(2)) {
            for(int attempt=0;attempt<12;attempt++) {
                var invite=create(admin,trip);var guest=fixture.actor(null,null);String key=Sql.id(),acceptKey=Sql.id(),path=base(trip)+"/"+invite.get("id");CountDownLatch start=new CountDownLatch(1);
                var accepting=pool.submit(()->{start.await();return guest.write("POST","/api/invitations/accept",Map.of("token",invite.get("token")),acceptKey);});
                var revoking=pool.submit(()->{start.await();return admin.write("DELETE",path,Map.of("version",1),key);});start.countDown();
                var a=accepting.get();var r=revoking.get();assertTrue(a.status()==200 && r.status()==409 || a.status()==410 && r.status()==200,a.status()+"/"+r.status());
                var row=Sql.one(db,"SELECT used_by,revoked_at,version FROM invitations WHERE id=?",invite.get("id"));assertEquals(2L,row.get("version"));
                assertEquals(a.status()==200,row.get("used_by")!=null);assertEquals(r.status()==200,row.get("revoked_at")!=null);
                assertEquals(a.status()==200?1:0,db.queryForObject("SELECT count(*) FROM memberships WHERE trip_id=? AND user_id=?",Integer.class,trip,guest.id));
                assertEquals(a.status(),guest.write("POST","/api/invitations/accept",Map.of("token",invite.get("token")),acceptKey).status());assertEquals(r.status(),admin.write("DELETE",path,Map.of("version",1),key).status());
            }
            var invite=create(admin,trip);String path=base(trip)+"/"+invite.get("id");CountDownLatch start=new CountDownLatch(1);
            var one=pool.submit(()->{start.await();return admin.write("DELETE",path,Map.of("version",1));});var two=pool.submit(()->{start.await();return second.write("DELETE",path,Map.of("version",1));});start.countDown();
            assertEquals(List.of(200,409),java.util.stream.Stream.of(one.get().status(),two.get().status()).sorted().toList());
        }
    }
    @Test void v4UpgradeKeepsLegacyIdentityTokensStateAndReceiptsThenValidatesRestart() {
        String schema="invite_upgrade_"+Sql.id().replace("-","");
        try {
            var config=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource()).schemas(schema).defaultSchema(schema).locations("classpath:db/migration");config.target("4").load().migrate();
            db.update("INSERT INTO "+schema+".users VALUES('u','synthetic','가상','dummy')");db.update("INSERT INTO "+schema+".trips(id,name,destination,created_at) VALUES('t','가상','가상',0)");
            db.update("INSERT INTO "+schema+".memberships VALUES('t','u','admin')");
            for(String hash:List.of("legacy-pending","legacy-used","legacy-expired"))db.update("INSERT INTO "+schema+".invitations VALUES(?,'t','u','editor',?,?)",hash,hash.endsWith("expired")?0:Long.MAX_VALUE,hash.endsWith("used")?"u":null);
            db.update("INSERT INTO "+schema+".idempotency VALUES('u','legacy-key-123456',?,201,'legacy response','invitation','t')","0".repeat(64));
            config.target("latest").load().migrate();
            var rows=db.queryForList("SELECT * FROM "+schema+".invitations");assertEquals(3,rows.size());assertEquals(3,rows.stream().map(r->r.get("id")).distinct().count());
            for(var row:rows){assertDoesNotThrow(()->UUID.fromString((String)row.get("id")));assertEquals(1L,row.get("version"));assertNull(row.get("revoked_at"));}
            assertEquals(Set.of("legacy-pending","legacy-used","legacy-expired"),new HashSet<>(rows.stream().map(r->r.get("token_hash")).toList()));
            assertEquals("legacy response",db.queryForObject("SELECT response_text FROM "+schema+".idempotency",String.class));
            config.load().validate();config.load().migrate();assertEquals(rows,db.queryForList("SELECT * FROM "+schema+".invitations"));
        } finally {db.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");}
    }
}
