package dev.yeomoa;

import static dev.yeomoa.ApiResponses.send;
import static dev.yeomoa.ApiResponses.sessionBody;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Map;
import org.springframework.stereotype.Component;

@Component
final class AccountRoutes {
    private final AuthenticationService auth;
    private final AccountService accounts;
    private final ApiRequests requests;

    AccountRoutes(AuthenticationService auth, AccountService accounts, ApiRequests requests) {
        this.auth = auth;
        this.accounts = accounts;
        this.requests = requests;
    }

    void session(HttpServletResponse response, AuthenticationService.Session session) throws IOException {
        AuthenticationService.Login result = auth.session(session);
        if (result.cookie() != null) response.setHeader("Set-Cookie", result.cookie());
        send(response, 200, sessionBody(result));
    }

    void authenticate(HttpServletRequest request, HttpServletResponse response,
                      AuthenticationService.Session session) throws IOException {
        boolean register = request.getRequestURI().equals("/api/register");
        AuthenticationService.Login result = auth.authenticate(session, requests.body(request), register);
        response.setHeader("Set-Cookie", result.cookie());
        send(response, register ? 201 : 200, sessionBody(result));
    }

    void handle(HttpServletRequest request, HttpServletResponse response,
                AuthenticationService.Session session) throws IOException {
        String actor = session.userId();
        switch (request.getMethod() + " " + request.getRequestURI()) {
            case "GET /api/account" -> send(response, 200, requests.read(session, () -> accounts.preview(actor)));
            case "PUT /api/account/profile" -> {
                Object raw = requests.body(request);
                send(response, requests.mutate(request, session, raw, () -> {}, () -> accounts.profile(actor, raw)), false);
            }
            case "PUT /api/account/password", "DELETE /api/account" -> {
                accounts.change(session, requests.body(request), request.getMethod().equals("DELETE"));
                loggedOut(response);
            }
            case "POST /api/logout" -> {
                auth.logout(session, requests.body(request));
                loggedOut(response);
            }
            default -> throw DomainFailure.notFound();
        }
    }

    private static void loggedOut(HttpServletResponse response) throws IOException {
        response.setHeader("Set-Cookie", AuthenticationService.cookie("", 0));
        send(response, 200, Map.of("loggedOut", true));
    }
}
