package dev.yeomoa;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

final class ApiResponses {
    private ApiResponses() { }

    static Map<String, Object> sessionBody(AuthenticationService.Login result) {
        Map<String, Object> body = new LinkedHashMap<>(result.body());
        body.put("features", Map.ofEntries(
            Map.entry("places",true), Map.entry("placeVotes",true), Map.entry("itinerary",true), Map.entry("tripExport",true), Map.entry("maps",true),
            Map.entry("invitationManagement",true), Map.entry("memberRoles",true), Map.entry("history",true), Map.entry("changeAlerts",true),
            Map.entry("atlas",true), Map.entry("expenses",true), Map.entry("accountManagement",true),
            Map.entry("tripManagement",true), Map.entry("adminTransfer",true), Map.entry("memberExit",true)));
        return body;
    }

    static void send(HttpServletResponse response, int status, Object body) throws IOException {
        text(response, status, MutationService.json(body));
    }

    static void send(HttpServletResponse response, MutationService.Reply reply, boolean invitationAccept) throws IOException {
        if (reply.replay() && !invitationAccept) response.setHeader("Idempotency-Replayed", "true");
        text(response, reply.status(), reply.text());
    }

    private static void text(HttpServletResponse response, int status, String text) throws IOException {
        WebConfiguration.RequestBudget.checkCurrent();
        response.setStatus(status);
        response.setHeader("Cache-Control", "no-store");
        response.setContentType("application/json; charset=utf-8");
        response.getOutputStream().write(text.getBytes(StandardCharsets.UTF_8));
    }
}
