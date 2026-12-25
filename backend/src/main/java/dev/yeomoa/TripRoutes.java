package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
final class TripRoutes {
    private static final Pattern TRIP = Pattern.compile(
        "/api/trips/([a-zA-Z0-9-]+)(?:/(tasks|task-templates|members|invitations|expenses|settlements|budgets|archive|copy|admin-transfer|leave|remove-member)(?:/([a-zA-Z0-9-]+))?)?");
    private static final Pattern HISTORY = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/history");

    private static final Pattern HISTORY_READ = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/history/read");
    private static final Pattern ATLAS = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/atlas");
    private final AtlasService atlas;
    private static final Pattern PERSONAL = Pattern.compile("/api/my-task-templates(?:/([a-zA-Z0-9-]+))?");
    private final PersonalTemplates personal;
    private final ExpenseService expenses;
    private final TripService trips;
    private final TripLifecycle lifecycle;
    private final PreparationService tasks;
    private final HistoryService history;
    private final ScheduleReminders reminders;
    private final AuthenticationService auth;
    private final ApiRequests requests;
    private final MutationService mutations;

    TripRoutes(TripLifecycle lifecycle, ExpenseService expenses, AtlasService atlas, TripService trips, PreparationService tasks, HistoryService history,
               AuthenticationService auth, ApiRequests requests, MutationService mutations, ScheduleReminders reminders, PersonalTemplates personal) {
        this.personal = personal;
        this.reminders = reminders;
        this.atlas = atlas;
        this.expenses = expenses;
        this.lifecycle = lifecycle;
        this.trips = trips;
        this.tasks = tasks;
        this.history = history;
        this.auth = auth;
        this.requests = requests;
        this.mutations = mutations;
    }

    void handle(HttpServletRequest request, HttpServletResponse response, AuthenticationService.Session session)
            throws IOException {
        String path = request.getRequestURI();
        String method = request.getMethod();
        String actor = session.userId();
        var library = PERSONAL.matcher(path);
        if (library.matches()) {
            String id = library.group(1);
            if (id==null && method.equals("GET")) {
                send(response,200,requests.read(session,()->Map.of("userId",actor,"templates",personal.list(actor))));
            } else if (id==null && method.equals("POST") || id!=null && List.of("PUT","DELETE").contains(method)) {
                Object raw = requests.body(request);
                send(response,mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,
                    ()->{},()->personal.save(actor,method,id,raw)),false);
            } else throw DomainFailure.notFound();
            return;
        }
        if (path.equals("/api/trips")) {
            if (method.equals("GET")) {
                send(response, 200, requests.read(session, () -> Map.of("trips", trips.list(actor))));
            } else if (method.equals("POST")) {
                Object raw = requests.body(request);
                var input = trips.input(raw, false);
                send(response, mutations.mutate(session, request.getHeader("Idempotency-Key"), method, path,
                    raw, () -> {}, () -> trips.create(actor, input)), false);
            } else throw DomainFailure.notFound();
            return;
        }
        if (path.equals("/api/invitations/accept") && method.equals("POST")) {
            Object raw = requests.body(request);
            Object value = Input.object(raw, List.of("token")).get("token");
            if (!(value instanceof String token) || !token.matches("[A-Za-z0-9_-]{43}")) {
                throw DomainFailure.notFound();
            }
            send(response, mutations.mutate(session, request.getHeader("Idempotency-Key"), method, path, raw,
                () -> trips.invitation(token, actor, true), () -> trips.accept(token, actor)), true);
            return;
        }
        if (path.equals("/api/atlas") && method.equals("GET")) {
            send(response, 200, requests.read(session, () -> atlas.overview(actor)));
            return;
        }
        var points = ATLAS.matcher(path);
        if (points.matches()) {
            String trip = points.group(1);
            if (method.equals("GET")) {
                send(response, 200, requests.read(session, () -> atlas.route(trip, actor)));
            } else if (method.equals("PUT")) {
                Object raw = requests.body(request);
                send(response, mutations.mutate(session, request.getHeader("Idempotency-Key"), method, path, raw,
                    () -> trips.member(trip, actor, "read", true),
                    () -> atlas.save(trip, actor, raw)), false);
            } else throw DomainFailure.notFound();
            return;
        }
        var endpoint = HISTORY_READ.matcher(path);
        if (method.equals("PUT") && endpoint.matches()) {
            String trip=endpoint.group(1);
            trips.member(trip,actor,"read",false);
            Object raw=requests.body(request);
            send(response, mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,
                () -> trips.member(trip,actor,"read",false), () -> history.acknowledge(trip,actor,raw)),false);
            return;
        }
        var changes = HISTORY.matcher(path);
        if (changes.matches() && method.equals("GET")) {
            send(response, 200, requests.read(session, () -> historyPage(request, changes.group(1), actor)));
            return;
        }
        var match = TRIP.matcher(path);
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
        for (var parameter : request.getParameterMap().entrySet()) {
            if (!List.of("limit", "cursor").contains(parameter.getKey()) || parameter.getValue().length != 1) {
                throw HistoryService.invalidPage();
            }
        }
        return history.list(trip, actor, request.getParameter("limit"), request.getParameter("cursor"));
    }

    private Object read(String trip, String actor, String collection, String id) {
        trips.member(trip, actor, "read", true);
        if (collection == null) {
            var details=trips.get(trip,actor);
            details.put("unreadCount",history.unread(trip,actor));
            return Map.of("trip",details, "reminders",reminders.upcoming(trip, actor, Instant.now()));
        }
        if (collection.equals("expenses") && id == null) return expenses.read(trip, actor);
        if (collection.equals("members") && id == null) return Map.of(
            "members", trips.members(trip, actor), "selfVersion", trips.membershipVersion(trip,actor));
        if (collection.equals("invitations") && id == null) {
            return Map.of("invitations", trips.pendingInvitations(trip, actor));
        }
        if (collection.equals("tasks")) {
            if (id == null) return tasks.list(trip, actor);
            return tasks.detail(trip, id, actor);
        }
        throw DomainFailure.notFound();
    }

    private MutationService.Reply write(HttpServletRequest request, AuthenticationService.Session session,
                                        String trip, String collection, String id) throws IOException {
        String actor = session.userId();
        String method = request.getMethod();
        String path = request.getRequestURI();
        String key = request.getHeader("Idempotency-Key");

        if (id == null && collection == null && method.equals("DELETE")) {
            Object raw = requests.body(request);
            var result = mutations.mutate(session,key,method,path,raw,()->{},
                ()->lifecycle.delete(trip,actor,raw));
            lifecycle.drain();
            return result;
        }
        if (id == null && method.equals("POST") && ("leave".equals(collection) || "remove-member".equals(collection))) {
            boolean removing = "remove-member".equals(collection);
            if (removing) trips.member(trip,actor,"admin",false);
            Object raw = requests.body(request);
            return mutations.mutate(session,key,method,path,raw,()->{
                if (removing) trips.member(trip,actor,"admin",false);
            },()->lifecycle.exit(trip,actor,removing,raw));
        }
        if (id == null && "admin-transfer".equals(collection) && method.equals("POST")) {
            // A successful handover leaves the caller an editor, so allow receipt lookup by a current member.
            trips.member(trip,actor,"read",false);
            Object raw = requests.body(request);
            return mutations.mutate(session,key,method,path,raw,()->trips.member(trip,actor,"read",false),
                ()->lifecycle.transfer(trip,actor,raw));
        }
        if (id == null && ("archive".equals(collection) && method.equals("PUT")
                || "copy".equals(collection) && method.equals("POST"))) {
            trips.member(trip,actor,"read",false);
            Object raw = requests.body(request);
            return mutations.mutate(session,key,method,path,raw,()->trips.member(trip,actor,"read",false),
                ()->"archive".equals(collection) ? lifecycle.archive(trip,actor,raw) : lifecycle.copy(trip,actor,raw));
        }
        // Check access before reading the body. Recheck inside the transaction, including on replay.
        boolean admin = "invitations".equals(collection) || "members".equals(collection);
        trips.member(trip, actor, admin ? "admin" : "write", false);
        if ("tasks".equals(collection) && id != null) tasks.checkWriteAccess(trip, id, actor);
        Object raw = requests.body(request);
        if ("budgets".equals(collection)) {
            if (id == null || !List.of("PUT","DELETE").contains(method)) throw DomainFailure.notFound();
            return mutations.mutate(session,key,method,path,raw,
                () -> trips.member(trip,actor,"write",true),
                () -> expenses.budget(trip,id,method.equals("DELETE"),raw));
        }
        if ("expenses".equals(collection) || "settlements".equals(collection)) {
            if (method.equals("POST") && id == null || method.equals("DELETE") && id != null
                    || method.equals("PUT") && id != null && collection.equals("expenses")) {
                return mutations.mutate(session, key, method, path, raw,
                    () -> trips.member(trip, actor, "write", true),
                    () -> expenses.write(trip, actor, collection, method, id, raw));
            }
            throw DomainFailure.notFound();
        }
        if ("task-templates".equals(collection) && id == null && method.equals("POST")) {
            return mutations.mutate(session, key, method, path, raw,
                () -> trips.member(trip, actor, "write", true),
                () -> tasks.applyTemplate(trip, actor, raw instanceof Map<?,?> body && body.containsKey("personalId")
                        ? personal.select(actor,raw) : PreparationRequests.template(raw)));
        }
        if (collection == null && method.equals("PUT")) {
            return mutations.mutate(session, key, method, path, raw,
                () -> trips.member(trip, actor, "write", true),
                () -> trips.update(actor, trip, trips.input(raw, true)));
        }
        if ("tasks".equals(collection)) {
            if (method.equals("POST") && id == null || method.equals("PUT") && id != null) {
                return mutations.mutate(session, key, method, path, raw, () -> {
                    trips.member(trip, actor, "write", false);
                    if (id != null) tasks.checkWriteAccess(trip, id, actor);
                }, () -> {
                    var input = PreparationRequests.task(raw, id != null);
                    tasks.authorize(trip, id, actor, input);
                    return id == null ? tasks.create(trip, actor, input) : tasks.update(trip, id, actor, input);
                });
            }
            if (method.equals("DELETE") && id != null) {
                return mutations.mutate(session, key, method, path, raw,
                    () -> tasks.authorize(trip, id, actor, null), () -> tasks.delete(trip, id, actor, raw));
            }
        }
        if ("members".equals(collection) && id != null && method.equals("PUT")) {
            return mutations.mutate(session, key, method, path, raw,
                () -> trips.managedMember(trip, actor, id), () -> trips.changeMemberRole(trip, actor, id, raw));
        }
        if ("invitations".equals(collection)) {
            if (method.equals("POST") && id == null) {
                return mutations.mutate(session, key, method, path, raw,
                    () -> trips.member(trip, actor, "admin", true), () -> trips.invite(trip, actor, raw, auth));
            }
            if (method.equals("DELETE") && id != null) {
                return mutations.mutate(session, key, method, path, raw, () -> {
                    trips.member(trip, actor, "admin", true);
                    trips.managedInvitation(trip, id);
                }, () -> trips.revokeInvitation(trip, id, raw));
            }
        }
        throw DomainFailure.notFound();
    }
}
