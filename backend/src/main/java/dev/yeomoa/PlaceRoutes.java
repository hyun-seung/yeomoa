package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
final class PlaceRoutes {
    static final Pattern PATH = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/places(?:/([a-zA-Z0-9-]+)(/vote)?)?");

    private final PlaceService places;
    private final ApiRequests requests;
    private final MutationService mutations;

    PlaceRoutes(PlaceService places, ApiRequests requests, MutationService mutations) {
        this.places = places;
        this.requests = requests;
        this.mutations = mutations;
    }

    void handle(HttpServletRequest request, HttpServletResponse response, AuthenticationService.Session session,
                Matcher match) throws IOException {
        String path = request.getRequestURI();
        String method = request.getMethod();
        String trip = match.group(1), id = match.group(2), actor = session.userId();
        boolean voting = match.group(3) != null;
        if (voting && !method.equals("PUT")) throw DomainFailure.notFound();
        if (method.equals("GET")) {
            send(response, 200, requests.read(session, () -> id == null
                ? Map.of("places", places.list(trip, actor)) : Map.of("place", places.get(trip, id, actor))));
            return;
        }
        if (!(method.equals("POST") && id == null || List.of("PUT", "DELETE").contains(method) && id != null)) {
            throw DomainFailure.notFound();
        }

        places.authorize(trip, id, actor, "write", false);
        Object raw = requests.body(request);
        send(response, mutations.mutate(session, request.getHeader("Idempotency-Key"), method, path, raw,
            () -> places.authorize(trip, id, actor, "write", true),
            () -> voting ? places.vote(trip, id, actor, raw)
                : method.equals("DELETE") ? places.delete(trip, id, raw)
                : places.save(trip, id, actor, places.input(raw, id != null))), false);
    }
}
