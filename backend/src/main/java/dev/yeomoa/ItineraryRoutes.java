package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
final class ItineraryRoutes {
    static final Pattern PATH = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/itinerary(?:/([a-zA-Z0-9-]+))?");

    private final ItineraryService itinerary;
    private final TripExport tripExport;
    private final ApiRequests requests;
    private final MutationService mutations;

    ItineraryRoutes(ItineraryService itinerary, TripExport tripExport, ApiRequests requests, MutationService mutations) {
        this.tripExport = tripExport;
        this.itinerary = itinerary;
        this.requests = requests;
        this.mutations = mutations;
    }

    void handle(HttpServletRequest request, HttpServletResponse response, AuthenticationService.Session session,
                Matcher match) throws IOException {
        String path = request.getRequestURI();
        String method = request.getMethod();
        String trip = match.group(1), id = match.group(2), actor = session.userId();
        if ("export".equals(id)) {
            if (!method.equals("GET")) throw DomainFailure.notFound();
            send(response, 200, requests.read(session, () -> tripExport.read(trip, actor)));
            return;
        }
        if (method.equals("GET") && id == null) {
            send(response, 200, requests.read(session, () -> itinerary.list(trip, actor)));
            return;
        }
        if (!(method.equals("POST") && id == null || method.equals("PUT") && id != null
                || method.equals("DELETE") && id != null && !id.equals("order"))) throw DomainFailure.notFound();

        itinerary.authorize(trip, id, actor, null, false);
        Object raw = requests.body(request);
        send(response, mutations.mutate(session, request.getHeader("Idempotency-Key"), method, path, raw,
            () -> itinerary.authorize(trip, id, actor, raw, true),
            () -> method.equals("DELETE") ? itinerary.delete(trip, id, actor, raw)
                : "order".equals(id) ? itinerary.reorder(trip, actor, raw) : itinerary.save(trip, id, actor, raw)), false);
    }
}
