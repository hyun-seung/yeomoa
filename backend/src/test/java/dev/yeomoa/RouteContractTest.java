package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

@YeomoaIntegration
class RouteContractTest extends ApiTestSupport {
    @Test void roleChecksPrecedeBodyValidationForProtectedWrites() throws Exception {
        Client admin = actor(null, null);
        String trip = trip(admin);
        String base = "/api/trips/" + trip;
        Client viewer = actor("viewer", trip);
        Client editor = actor("editor", trip);

        // Missing content type distinguishes permission denial from body parsing.
        for (String path : List.of("/expenses", "/settlements")) {
            assertError(viewer.write("POST", base + path, null), 403, "READ_ONLY");
            assertError(editor.write("POST", base + path, null), 415, "JSON_REQUIRED");
        }
        assertError(viewer.write("PUT", base + "/budgets/KRW", null), 403, "READ_ONLY");
        assertError(editor.write("PUT", base + "/members/" + viewer.id, null), 403, "ADMIN_ONLY");
        assertError(editor.write("POST", base + "/invitations", null), 403, "ADMIN_ONLY");
        assertError(admin.write("POST", base + "/invitations", null), 415, "JSON_REQUIRED");
    }

    @Test void unsupportedSubresourcesAndMethodsNeverCreateReceipts() throws Exception {
        Client admin = actor(null, null);
        String base = "/api/trips/" + trip(admin);
        String key = Sql.id();
        for (String path : List.of("/members/unknown", "/invitations/unknown", "/expenses/unknown",
                                  "/settlements", "/budgets", "/archive")) {
            assertError(admin.get(base + path), 404, "NOT_FOUND");
        }
        for (String path : List.of("/settlements/unknown", "/budgets", "/expenses", "/invitations")) {
            assertError(admin.write("PUT", base + path, Map.of(), key), 404, "NOT_FOUND");
        }
        assertEquals(0, db.queryForObject("SELECT count(*) FROM idempotency WHERE actor_id=? AND key=?",
            Integer.class, admin.id, key));
    }

    @Test void onlyInvitationAcceptanceOmitsTheReplayHeader() throws Exception {
        Client admin = actor(null, null);
        Client guest = actor(null, null);
        String tripId = trip(admin);
        String path = "/api/trips/" + tripId + "/invitations";
        String issueKey = Sql.id();
        Map<String, String> invitation = Map.of("role", "editor");
        Result issued = admin.write("POST", path, invitation, issueKey);
        assertEquals(201, issued.status());
        Result repeated = admin.write("POST", path, invitation, issueKey);
        assertEquals(issued.data(), repeated.data());
        assertEquals("true", repeated.headers().firstValue("Idempotency-Replayed").orElseThrow());

        String acceptKey = Sql.id();
        Map<String, Object> token = Map.of("token", issued.item("invitation").get("token"));
        for (int i = 0; i < 2; i++) {
            Result joined = guest.write("POST", "/api/invitations/accept", token, acceptKey);
            assertEquals(200, joined.status());
            assertEquals(Map.of("tripId", tripId, "role", "editor"), joined.data());
            assertTrue(joined.headers().firstValue("Idempotency-Replayed").isEmpty());
        }
        assertError(admin.write("POST", path, invitation, issueKey), 410, "INVITE_INACTIVE");
    }

    private static void assertError(Result response, int status, String code) {
        assertEquals(status, response.status());
        assertEquals(code, response.item("error").get("code"));
    }
}
