package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;
import static dev.yeomoa.ApiResponses.sessionBody;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Map;
import org.springframework.boot.webmvc.error.ErrorController;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ApiController implements ErrorController {
    private final AuthenticationService auth;
    private final ApiRequests requests;
    private final StaticAssets assets;
    private final WebConfiguration.MapsSettings maps;
    private final AccountService accounts;
    private final MutationService mutations;
    private final TripRoutes trips;
    private final ItineraryRoutes itinerary;
    private final PlaceRoutes places;
    private final ReservationRoutes reservations;

    ApiController(AccountService accounts, MutationService mutations, AuthenticationService auth, ApiRequests requests, StaticAssets assets,
                  WebConfiguration.MapsSettings maps, TripRoutes trips, ItineraryRoutes itinerary,
                  PlaceRoutes places, ReservationRoutes reservations) {
        this.accounts = accounts;
        this.mutations = mutations;
        this.auth = auth;
        this.requests = requests;
        this.assets = assets;
        this.maps = maps;
        this.trips = trips;
        this.itinerary = itinerary;
        this.places = places;
        this.reservations = reservations;
    }

    @RequestMapping("/error")
    void containerError(HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (request.getDispatcherType() != DispatcherType.ERROR) throw DomainFailure.notFound();
        Object code = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
        int status = code instanceof Integer i && i >= 400 && i < 600 ? i : 500;
        DomainFailure failure = switch (status) {
            case 408 -> new DomainFailure(408, "UPLOAD_TIMEOUT", "전송 시간이 초과되었어요. 같은 파일로 다시 시도해 주세요.");
            case 404 -> DomainFailure.notFound();
            default -> new DomainFailure(status, "INTERNAL", "요청 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.");
        };
        ApiErrorAdvice.write(response, failure, request.getMethod().equals("HEAD"));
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
        var session = (AuthenticationService.Session) request.getAttribute("yeomoa.session");
        if (method.equals("GET") && path.equals("/api/session")) {
            var result = auth.session(session);
            if (result.cookie() != null) response.setHeader("Set-Cookie", result.cookie());
            send(response, 200, sessionBody(result));
            return;
        }
        if (method.equals("POST") && (path.equals("/api/login") || path.equals("/api/register"))) {
            boolean register = path.equals("/api/register");
            var result = auth.authenticate(session, requests.body(request), register);
            response.setHeader("Set-Cookie", result.cookie());
            send(response, register ? 201 : 200, sessionBody(result));
            return;
        }

        if (session == null || session.userId() == null) throw DomainFailure.expired();
        if (path.equals("/api/account") && method.equals("GET")) {
            send(response,200,requests.read(session,()->accounts.preview(session.userId())));
            return;
        }
        if (path.equals("/api/account/profile") && method.equals("PUT")) {
            Object raw = requests.body(request);
            send(response,mutations.mutate(session,request.getHeader("Idempotency-Key"),method,path,raw,
                ()->{},()->accounts.profile(session.userId(),raw)),false);
            return;
        }
        if (path.equals("/api/account/password") && method.equals("PUT")
                || path.equals("/api/account") && method.equals("DELETE")) {
            accounts.change(session,requests.body(request),method.equals("DELETE"));
            response.setHeader("Set-Cookie",AuthenticationService.cookie("",0));
            send(response,200,Map.of("loggedOut",true));
            return;
        }
        if (path.equals("/api/maps-config") && method.equals("GET")) {
            send(response, 200, requests.read(session, maps::client));
            return;
        }
        if (path.equals("/api/logout") && method.equals("POST")) {
            auth.logout(session, requests.body(request));
            response.setHeader("Set-Cookie", AuthenticationService.cookie("", 0));
            send(response, 200, Map.of("loggedOut", true));
            return;
        }

        var schedule = ItineraryRoutes.PATH.matcher(path);
        var place = PlaceRoutes.PATH.matcher(path);
        var reservation = ReservationRoutes.PATH.matcher(path);
        if (schedule.matches()) itinerary.handle(request, response, session, schedule);
        else if (place.matches()) places.handle(request, response, session, place);
        else if (reservation.matches()) reservations.handle(request, response, session, reservation);
        else trips.handle(request, response, session);
    }
}
