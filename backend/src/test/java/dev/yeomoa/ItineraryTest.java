package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class ItineraryTest extends ApiTestSupport {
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
}
