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
final class ReservationRoutes {
    static final Pattern PATH = Pattern.compile("/api/trips/([a-zA-Z0-9-]+)/reservations(?:/([a-zA-Z0-9-]+)(/attachments(?:/([a-zA-Z0-9-]+)(/content)?)?)?)?");

    private final ReservationService reservations;
    private final AttachmentService files;
    private final TripService trips;
    private final ApiRequests requests;
    private final MutationService mutations;

    ReservationRoutes(ReservationService reservations, AttachmentService files, TripService trips,
                      ApiRequests requests, MutationService mutations) {
        this.reservations = reservations;
        this.files = files;
        this.trips = trips;
        this.requests = requests;
        this.mutations = mutations;
    }

    void handle(HttpServletRequest request, HttpServletResponse response, AuthenticationService.Session session,
                Matcher match) throws IOException {
        String path = request.getRequestURI();
        String method = request.getMethod();
        String trip = match.group(1), reservation = match.group(2), attachmentPath = match.group(3),
            id = match.group(4), content = match.group(5), actor = session.userId();
        boolean reading = List.of("GET", "HEAD").contains(method);
        if (attachmentPath != null) {
            if (content != null && reading) {
                files.content(request, response, session, trip, reservation, id);
                return;
            }
            files.authorize(trip, reservation, actor, reading ? "read" : "write", false);
            if (reading) {
                Object result = requests.read(session, () -> {
                    files.authorize(trip, reservation, actor, "read", true);
                    return id == null ? Map.of("attachments", files.list(reservation, actor))
                        : Map.of("attachment", files.metadata(files.attachment(reservation, id, false, false)));
                });
                send(response, 200, result);
                return;
            }
            if (method.equals("POST") && id == null) {
                send(response, files.upload(request, session, trip, reservation, path), false);
                return;
            }
            if (method.equals("DELETE") && id != null && content == null) {
                files.attachment(reservation, id, true, false);
                Object raw = requests.body(request);
                send(response, files.delete(session, trip, reservation, id, path, request.getHeader("Idempotency-Key"), raw), false);
                return;
            }
            throw DomainFailure.notFound();
        }
        if (method.equals("GET")) {
            send(response, 200, requests.read(session, () -> reservation == null
                ? Map.of("reservations", reservations.list(trip, actor))
                : Map.of("reservation", reservations.get(trip, reservation, actor, "read", true))));
            return;
        }
        if (!(method.equals("POST") && reservation == null || method.equals("PUT") && reservation != null)) {
            throw DomainFailure.notFound();
        }

        if (reservation == null) trips.member(trip, actor, "write", false);
        else reservations.get(trip, reservation, actor, "write", false);
        Object raw = requests.body(request);
        Map<String, Object> in = reservations.input(raw, reservation != null);
        send(response, mutations.mutate(session, request.getHeader("Idempotency-Key"), method, path, raw, () -> {
            if (reservation == null) trips.member(trip, actor, "write", true);
            else reservations.get(trip, reservation, actor, "write", true);
        }, () -> reservations.save(trip, reservation, actor, in)), false);
    }
}
