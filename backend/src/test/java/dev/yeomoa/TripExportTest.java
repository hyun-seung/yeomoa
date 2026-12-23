package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

@YeomoaIntegration
class TripExportTest extends ApiTestSupport {
    @Test void currentReadersOnlyAndNoExportWrites() throws Exception {
        Client owner = actor(null, null);
        String id = trip(owner), path = "/api/trips/" + id + "/itinerary/export";
        assertEquals(true, owner.get("/api/session").item("features").get("tripExport"));
        assertEquals(401, new Client().get(path).status());
        assertEquals(404, actor(null, null).get(path).status());
        assertEquals(200, actor("editor", id).get(path).status());
        Client viewer = actor("viewer", id);
        Result empty = viewer.get(path);
        assertEquals(200, empty.status());
        assertEquals("no-store", empty.headers().firstValue("cache-control").orElseThrow());
        assertEquals(List.of(), empty.data().get("entries"));
        assertEquals(List.of(), empty.data().get("reservations"));
        for (String method : List.of("POST", "PUT", "DELETE"))
            assertEquals(404, owner.write(method, path, Map.of()).status());
        db.update("UPDATE memberships SET departed=true WHERE trip_id=? AND user_id=?", id, viewer.id);
        assertEquals(404, viewer.get(path).status());
    }

    @Test void projectionPreservesPlanOrderAndOmitsSensitiveBookingAndTripFields() throws Exception {
        Client owner = actor(null, null);
        String id = trip(owner), base = "/api/trips/" + id, path = base + "/itinerary";
        String place = owner.write("POST", base + "/places", Map.of("name","해변 산책로")).id("place");
        var first = plan(1, "2030-04-03", "둘째 일정");
        first.put("placeId", place);
        assertEquals(201, owner.write("POST", path, first).status());
        assertEquals(201, owner.write("POST", path, plan(2, "2030-04-03", "첫 일정")).status());
        var ids = plans(owner, path).stream().map(row -> row.get("id")).toList().reversed();
        assertEquals(200, owner.write("PUT", path + "/order", Map.of("version",3,"day","2030-04-03","ids",ids)).status());
        assertEquals(201, owner.write("POST", path, plan(4, "2030-04-04", "REMOVED")).status());
        assertEquals(200, owner.write("DELETE", path + "/" + planId(owner,path,2), Map.of("version",5)).status());
        var booking = Input.map("title","야간 비행","type","flight","provider","EXCLUDED-AGENT",
            "startLocal","2030-04-03T23:50","startZone","Asia/Seoul","endLocal","2030-04-04T07:10",
            "endZone","Asia/Tokyo","bookingStatus","confirmed","paymentStatus","paid",
            "amount","1234.50","currency","USD","confirmationNumber","EXCLUDED-CODE");
        assertEquals(201, owner.write("POST", base + "/reservations", booking).status());
        Result result = actor("viewer", id).get(path + "/export");
        assertEquals(200, result.status());
        assertEquals(Set.of("trip","entries","reservations"), result.data().keySet());
        assertEquals(tripBody, result.item("trip"));
        var items = rows(result.data(), "entries");
        assertEquals(List.of("첫 일정","둘째 일정"), items.stream().map(row -> row.get("title")).toList());
        assertEquals("해변 산책로", items.getLast().get("placeName"));
        assertEquals(Set.of("day","title","localTime","zone","durationMinutes","placeName","placeDeleted"), items.getFirst().keySet());
        assertEquals(List.of(Map.of("title","야간 비행","type","flight","bookingStatus","confirmed",
            "startLocal","2030-04-03T23:50","startZone","Asia/Seoul","endLocal","2030-04-04T07:10","endZone","Asia/Tokyo")),
            rows(result.data(), "reservations"));
        String json = new String(result.bytes(), StandardCharsets.UTF_8);
        for (String hidden : List.of("REMOVED", "EXCLUDED", "1234.50", id, owner.id, place))
            assertFalse(json.contains(hidden));
    }

    @Test void previewAssetsAreServedWithNoStoreAndNoMapScript() throws Exception {
        var browser = new Client();
        for (String file : List.of("export.html","export.js","export.css")) {
            Result response = browser.get("/" + file);
            assertEquals(200, response.status());
            assertEquals("no-store", response.headers().firstValue("cache-control").orElseThrow());
            assertFalse(new String(response.bytes(), StandardCharsets.UTF_8).contains("maps.js"));
            assertEquals(404, browser.get("/public/" + file).status());
        }
    }
}
