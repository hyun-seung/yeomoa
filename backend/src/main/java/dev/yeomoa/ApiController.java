package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.regex.Matcher;
import org.springframework.boot.webmvc.error.ErrorController;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ApiController implements ErrorController {
    private final StaticAssets assets;
    private final ApiRequests requests;
    private final WebConfiguration.MapsSettings maps;
    private final AccountRoutes accounts;
    private final TripRoutes trips;
    private final List<AuthenticatedRoute> routes;

    ApiController(StaticAssets assets, ApiRequests requests, WebConfiguration.MapsSettings maps,
                  AccountRoutes accounts, TripRoutes trips, List<AuthenticatedRoute> routes) {
        this.assets = assets;
        this.requests = requests;
        this.maps = maps;
        this.accounts = accounts;
        this.trips = trips;
        this.routes = routes;
    }

    @RequestMapping("/error")
    void containerError(HttpServletRequest request, HttpServletResponse response) throws IOException {
        ApiErrorAdvice.containerError(request, response);
    }

    @RequestMapping("/**")
    void handle(HttpServletRequest request, HttpServletResponse response) throws IOException {
        try {
            route(request, response);
        } catch (JsonRequestBody.Pending pending) {
            // Servlet callbacks own this request until the completed body is redispatched.
        }
    }

    private void route(HttpServletRequest request, HttpServletResponse response) throws IOException {
        WebConfiguration.RequestBudget.checkCurrent();
        String path = request.getRequestURI();
        String method = request.getMethod();
        if (!path.startsWith("/api/")) {
            assets.serve(path, method, request, response);
            return;
        }
        AuthenticationService.Session session = (AuthenticationService.Session) request.getAttribute("yeomoa.session");
        if (method.equals("GET") && path.equals("/api/session")) {
            accounts.session(response, session);
            return;
        }
        if (method.equals("POST") && (path.equals("/api/login") || path.equals("/api/register"))) {
            accounts.authenticate(request, response, session);
            return;
        }

        if (session == null || session.userId() == null) throw DomainFailure.expired();
        if (path.equals("/api/account") || path.startsWith("/api/account/") || path.equals("/api/logout")) {
            accounts.handle(request, response, session);
            return;
        }
        if (path.equals("/api/maps-config") && method.equals("GET")) {
            send(response, 200, requests.read(session, maps::client));
            return;
        }

        for (AuthenticatedRoute route : routes) {
            Matcher match = route.path().matcher(path);
            if (!match.matches()) continue;
            route.handle(request, response, session, match);
            return;
        }
        trips.handle(request, response, session);
    }
}
