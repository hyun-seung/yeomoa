package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
final class ExpenseRoutes implements AuthenticatedRoute {
    private static final Pattern PATH = Pattern.compile(
        "/api/trips/([a-zA-Z0-9-]+)/(expenses|settlements|budgets)(?:/([a-zA-Z0-9-]+))?");

    private final ApiRequests requests;
    private final TripService trips;
    private final ExpenseService expenses;

    ExpenseRoutes(ApiRequests requests, TripService trips, ExpenseService expenses) {
        this.requests = requests;
        this.trips = trips;
        this.expenses = expenses;
    }

    @Override
    public Pattern path() {
        return PATH;
    }

    @Override
    public void handle(HttpServletRequest request, HttpServletResponse response,
                       AuthenticationService.Session session, Matcher match) throws IOException {
        String trip = match.group(1), resource = match.group(2), id = match.group(3);
        String actor = session.userId(), method = request.getMethod();
        if (method.equals("GET")) {
            send(response, 200, requests.read(session, () -> {
                trips.member(trip, actor, "read", true);
                if (!resource.equals("expenses") || id != null) throw DomainFailure.notFound();
                return expenses.read(trip, actor);
            }));
            return;
        }

        trips.member(trip, actor, "write", false);
        Object raw = requests.body(request);
        Runnable authorize = () -> trips.member(trip, actor, "write", true);
        if (resource.equals("budgets")) {
            if (id == null || !(method.equals("PUT") || method.equals("DELETE"))) throw DomainFailure.notFound();
            send(response, requests.mutate(request, session, raw, authorize,
                () -> expenses.budget(trip, id, method.equals("DELETE"), raw)), false);
            return;
        }
        ExpenseService.Operation operation = operation(resource, method, id);
        send(response, requests.mutate(request, session, raw, authorize,
            () -> expenses.write(trip, actor, operation, id, raw)), false);
    }

    private static ExpenseService.Operation operation(String resource, String method, String id) {
        boolean settlement = resource.equals("settlements");
        if (id == null && method.equals("POST")) {
            return settlement ? ExpenseService.Operation.SETTLE : ExpenseService.Operation.ADD;
        }
        if (id != null && method.equals("DELETE")) {
            return settlement ? ExpenseService.Operation.REVERSE : ExpenseService.Operation.REMOVE;
        }
        if (id != null && method.equals("PUT") && !settlement) return ExpenseService.Operation.EDIT;
        throw DomainFailure.notFound();
    }
}
