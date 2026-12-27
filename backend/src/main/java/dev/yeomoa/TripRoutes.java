package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
final class TripRoutes {
    private static final Pattern TRIP = Pattern.compile(
        "/api/trips/([a-zA-Z0-9-]+)(?:/(archive|copy)(?:/([a-zA-Z0-9-]+))?)?");
    private static final Pattern HISTORY = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/history");
    private static final Pattern HISTORY_READ = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/history/read");
    private static final Pattern ATLAS = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/atlas");
    private final AtlasService atlas;
    private final TripService trips;
    private final TripLifecycle lifecycle;
    private final HistoryService history;
    private final ScheduleReminders reminders;
    private final ApiRequests requests;

    TripRoutes(TripLifecycle lifecycle, AtlasService atlas, TripService trips, HistoryService history,
               ApiRequests requests, ScheduleReminders reminders) {
        this.reminders = reminders;
        this.atlas = atlas;
        this.lifecycle = lifecycle;
        this.trips = trips;
        this.history = history;
        this.requests = requests;
    }

    void handle(HttpServletRequest request, HttpServletResponse response, AuthenticationService.Session session)
            throws IOException {
        String path = request.getRequestURI();
        String method = request.getMethod();
        String actor = session.userId();
        if (path.equals("/api/trips")) {
            if (method.equals("GET")) {
                send(response, 200, requests.read(session, () -> Map.of("trips", trips.list(actor))));
            } else if (method.equals("POST")) {
                Object raw = requests.body(request);
                TripService.TripInput input = trips.input(raw, false);
                send(response, requests.mutate(request, session,
                    raw, () -> {}, () -> trips.create(actor, input)), false);
            } else throw DomainFailure.notFound();
            return;
        }
        if (path.equals("/api/atlas") && method.equals("GET")) {
            send(response, 200, requests.read(session, () -> atlas.overview(actor)));
            return;
        }
        Matcher points = ATLAS.matcher(path);
        if (points.matches()) {
            String trip = points.group(1);
            if (method.equals("GET")) {
                send(response, 200, requests.read(session, () -> atlas.route(trip, actor)));
            } else if (method.equals("PUT")) {
                Object raw = requests.body(request);
                send(response, requests.mutate(request, session, raw,
                    () -> trips.member(trip, actor, "read", true),
                    () -> atlas.save(trip, actor, raw)), false);
            } else throw DomainFailure.notFound();
            return;
        }
        Matcher endpoint = HISTORY_READ.matcher(path);
        if (method.equals("PUT") && endpoint.matches()) {
            String trip = endpoint.group(1);
            trips.member(trip, actor, "read", false);
            Object raw = requests.body(request);
            send(response, requests.mutate(request, session, raw,
                () -> trips.member(trip, actor, "read", false), () -> history.acknowledge(trip, actor, raw)), false);
            return;
        }
        Matcher changes = HISTORY.matcher(path);
        if (changes.matches() && method.equals("GET")) {
            send(response, 200, requests.read(session, () -> historyPage(request, changes.group(1), actor)));
            return;
        }
        Matcher match = TRIP.matcher(path);
        if (!match.matches()) throw DomainFailure.notFound();
        String trip = match.group(1), collection = match.group(2), id = match.group(3);
        if (method.equals("GET")) {
            send(response, 200, requests.read(session, () -> read(trip, actor, collection, id)));
        } else {
            send(response, write(request, session, trip, collection, id), false);
        }
    }

    private Map<String, Object> historyPage(HttpServletRequest request, String trip, String actor) {
        trips.member(trip, actor, "read", true);
        for (Map.Entry<String, String[]> parameter : request.getParameterMap().entrySet()) {
            if (!List.of("limit", "cursor").contains(parameter.getKey()) || parameter.getValue().length != 1) {
                throw HistoryService.invalidPage();
            }
        }
        return history.list(trip, actor, request.getParameter("limit"), request.getParameter("cursor"));
    }

    private Object read(String trip, String actor, String collection, String id) {
        trips.member(trip, actor, "read", true);
        if (collection != null || id != null) throw DomainFailure.notFound();
        Map<String, Object> details = trips.get(trip, actor);
        details.put("unreadCount", history.unread(trip, actor));
        return Map.of("trip", details, "reminders", reminders.upcoming(trip, actor, Instant.now()));
    }

    private MutationService.Reply write(HttpServletRequest request, AuthenticationService.Session session,
                                        String trip, String collection, String id) throws IOException {
        String actor = session.userId();
        String method = request.getMethod();
        if (collection == null && method.equals("DELETE")) {
            Object raw = requests.body(request);
            MutationService.Reply result = requests.mutate(request, session, raw, () -> {}, () -> lifecycle.delete(trip, actor, raw));
            lifecycle.drain();
            return result;
        }
        boolean archive = "archive".equals(collection) && method.equals("PUT");
        boolean copy = "copy".equals(collection) && method.equals("POST");
        if (id == null && (archive || copy)) {
            trips.member(trip, actor, "read", false);
            Object raw = requests.body(request);
            return requests.mutate(request, session, raw, () -> trips.member(trip, actor, "read", false),
                () -> archive ? lifecycle.archive(trip, actor, raw) : lifecycle.copy(trip, actor, raw));
        }

        trips.member(trip, actor, "write", false);
        Object raw = requests.body(request);
        if (collection != null || !method.equals("PUT")) throw DomainFailure.notFound();
        return requests.mutate(request, session, raw, () -> trips.member(trip, actor, "write", true),
            () -> trips.update(actor, trip, trips.input(raw, true)));
    }
}
