package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class PreparationAlertsTest extends ApiTestSupport {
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
}
