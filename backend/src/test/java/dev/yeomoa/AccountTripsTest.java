package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class AccountTripsTest extends ApiTestSupport {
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
        assertEquals(201,member.write("POST","/api/my-task-templates",Map.of("title","개인 여행","names",List.of("세면도구"))).status());
        var leave=Input.map("version",1,"confirm","회원 탈퇴","currentPassword",memberPassword,"managed",List.of());
        assertEquals(200,member.write("DELETE","/api/account",leave).status());
        assertEquals(401,member.get(path).status());
        assertEquals(0,db.queryForObject("SELECT count(*) FROM personal_task_templates WHERE user_id=?",Integer.class,member.id));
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
}
