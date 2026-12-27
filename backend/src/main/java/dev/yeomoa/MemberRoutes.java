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
final class MemberRoutes implements AuthenticatedRoute {
    private static final Pattern PATH = Pattern.compile("/api/invitations/accept"
        + "|/api/trips/([a-zA-Z0-9-]+)/(members|invitations|admin-transfer|leave|remove-member)(?:/([a-zA-Z0-9-]+))?");

    private final ApiRequests requests;
    private final TripService trips;
    private final InvitationService invitations;
    private final TripLifecycle lifecycle;

    MemberRoutes(ApiRequests requests, TripService trips, InvitationService invitations, TripLifecycle lifecycle) {
        this.requests = requests;
        this.trips = trips;
        this.invitations = invitations;
        this.lifecycle = lifecycle;
    }

    @Override
    public Pattern path() {
        return PATH;
    }

    @Override
    public void handle(HttpServletRequest request, HttpServletResponse response,
                       AuthenticationService.Session session, Matcher match) throws IOException {
        String trip = match.group(1), resource = match.group(2), id = match.group(3);
        if (trip == null) {
            if (!request.getMethod().equals("POST")) throw DomainFailure.notFound();
            send(response, accept(request, session), true);
            return;
        }
        if (request.getMethod().equals("GET")) {
            send(response, 200, requests.read(session, () -> read(trip, session.userId(), resource, id)));
            return;
        }
        send(response, write(request, session, trip, resource, id), false);
    }

    private Object read(String trip, String actor, String resource, String id) {
        trips.member(trip, actor, "read", true);
        if (id != null) throw DomainFailure.notFound();
        return switch (resource) {
            case "members" -> Map.of("members", trips.members(trip, actor),
                "selfVersion", trips.membershipVersion(trip, actor));
            case "invitations" -> Map.of("invitations", invitations.pending(trip, actor));
            default -> throw DomainFailure.notFound();
        };
    }

    private MutationService.Reply accept(HttpServletRequest request, AuthenticationService.Session session)
            throws IOException {
        Object raw = requests.body(request);
        Object value = Input.object(raw, List.of("token")).get("token");
        if (!(value instanceof String token) || !token.matches("[A-Za-z0-9_-]{43}")) {
            throw DomainFailure.notFound();
        }
        String actor = session.userId();
        return requests.mutate(request, session, raw, () -> invitations.lockForAcceptance(token, actor),
            () -> invitations.accept(token, actor));
    }

    private MutationService.Reply write(HttpServletRequest request, AuthenticationService.Session session,
                                        String trip, String resource, String id) throws IOException {
        String actor = session.userId();
        String method = request.getMethod();
        if (id == null && method.equals("POST")) {
            if (resource.equals("leave") || resource.equals("remove-member")) {
                boolean removing = resource.equals("remove-member");
                Runnable authorize = () -> {
                    if (removing) trips.member(trip, actor, "admin", false);
                };
                authorize.run();
                Object raw = requests.body(request);
                return requests.mutate(request, session, raw, authorize,
                    () -> lifecycle.exit(trip, actor, removing, raw));
            }
            if (resource.equals("admin-transfer")) {
                // On replay a successful handover has already made the caller an editor.
                trips.member(trip, actor, "read", false);
                Object raw = requests.body(request);
                return requests.mutate(request, session, raw, () -> trips.member(trip, actor, "read", false),
                    () -> lifecycle.transfer(trip, actor, raw));
            }
        }

        boolean admin = resource.equals("members") || resource.equals("invitations");
        trips.member(trip, actor, admin ? "admin" : "write", false);
        Object raw = requests.body(request);
        if (resource.equals("members") && id != null && method.equals("PUT")) {
            return requests.mutate(request, session, raw, () -> trips.managedMember(trip, actor, id),
                () -> trips.changeMemberRole(trip, actor, id, raw));
        }
        if (resource.equals("invitations") && id == null && method.equals("POST")) {
            return requests.mutate(request, session, raw, () -> trips.member(trip, actor, "admin", true),
                () -> invitations.issue(trip, actor, raw));
        }
        if (resource.equals("invitations") && id != null && method.equals("DELETE")) {
            return requests.mutate(request, session, raw, () -> {
                trips.member(trip, actor, "admin", true);
                invitations.lockForRevocation(trip, id);
            }, () -> invitations.revoke(trip, id, raw));
        }
        throw DomainFailure.notFound();
    }
}
