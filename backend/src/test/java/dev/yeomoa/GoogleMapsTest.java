package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

@YeomoaIntegration
class GoogleMapsTest extends ApiTestSupport {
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
}
