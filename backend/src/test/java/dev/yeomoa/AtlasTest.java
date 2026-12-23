package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class AtlasTest extends ApiTestSupport {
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
}
