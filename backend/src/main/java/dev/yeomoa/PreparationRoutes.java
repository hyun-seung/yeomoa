package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
final class PreparationRoutes {
    static final Pattern PATH = Pattern.compile(
        "/api/(?:my-task-templates|trips/(?<trip>[a-zA-Z0-9-]+)/(?<kind>tasks|task-templates))"
        + "(?:/(?<id>[a-zA-Z0-9-]+))?");

    private final TripService trips;
    private final PreparationService tasks;
    private final PersonalTemplates personal;
    private final ApiRequests requests;
    private final MutationService mutations;

    PreparationRoutes(TripService trips, PreparationService tasks, PersonalTemplates personal,
                      ApiRequests requests, MutationService mutations) {
        this.trips = trips;
        this.tasks = tasks;
        this.personal = personal;
        this.requests = requests;
        this.mutations = mutations;
    }

    void handle(HttpServletRequest request, HttpServletResponse response, AuthenticationService.Session session,
                Matcher match) throws IOException {
        String trip = match.group("trip"), id = match.group("id"), actor = session.userId();
        if (trip == null) {
            library(request, response, session, id);
            return;
        }
        boolean template = match.group("kind").equals("task-templates");
        if (request.getMethod().equals("GET")) {
            send(response, 200, requests.read(session, () -> {
                trips.member(trip, actor, "read", true);
                if (template) throw DomainFailure.notFound();
                return id == null ? tasks.list(trip, actor) : tasks.detail(trip, id, actor);
            }));
        } else {
            send(response, write(request, session, trip, id, template), false);
        }
    }

    private void library(HttpServletRequest request, HttpServletResponse response,
                         AuthenticationService.Session session, String id) throws IOException {
        String actor = session.userId(), method = request.getMethod();
        if (id == null && method.equals("GET")) {
            send(response, 200, requests.read(session, () -> Map.of("userId", actor, "templates", personal.list(actor))));
        } else if (id == null && method.equals("POST") || id != null && List.of("PUT", "DELETE").contains(method)) {
            Object raw = requests.body(request);
            send(response, mutations.mutate(session, request.getHeader("Idempotency-Key"), method, request.getRequestURI(),
                raw, () -> {}, () -> personal.save(actor, method, id, raw)), false);
        } else throw DomainFailure.notFound();
    }

    private void checkTaskAccess(String trip, String id, String actor) {
        trips.member(trip, actor, "write", false);
        if (id != null) tasks.checkWriteAccess(trip, id, actor);
    }

    private MutationService.Reply write(HttpServletRequest request, AuthenticationService.Session session,
                                        String trip, String id, boolean template) throws IOException {
        String actor = session.userId(), method = request.getMethod();
        String path = request.getRequestURI(), key = request.getHeader("Idempotency-Key");
        // Check before reading the body and again within the transaction, including replay.
        checkTaskAccess(trip, template ? null : id, actor);
        Object raw = requests.body(request);
        if (template) {
            if (id != null || !method.equals("POST")) throw DomainFailure.notFound();
            return mutations.mutate(session, key, method, path, raw,
                () -> trips.member(trip, actor, "write", true),
                () -> tasks.applyTemplate(trip, actor, raw instanceof Map<?,?> body && body.containsKey("personalId")
                    ? personal.select(actor, raw) : PreparationRequests.template(raw)));
        }
        if (method.equals("POST") && id == null || method.equals("PUT") && id != null) {
            return mutations.mutate(session, key, method, path, raw,
                () -> checkTaskAccess(trip, id, actor), () -> {
                    var input = PreparationRequests.task(raw, id != null);
                    tasks.authorize(trip, id, actor, input);
                    return id == null ? tasks.create(trip, actor, input) : tasks.update(trip, id, actor, input);
                });
        }
        if (method.equals("DELETE") && id != null) {
            return mutations.mutate(session, key, method, path, raw,
                () -> tasks.authorize(trip, id, actor, null), () -> tasks.delete(trip, id, actor, raw));
        }
        throw DomainFailure.notFound();
    }
}
