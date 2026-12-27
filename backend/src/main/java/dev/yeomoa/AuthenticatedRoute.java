package dev.yeomoa;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Each handler owns a disjoint set of paths. The controller matches only after checking the session.
interface AuthenticatedRoute {
    Pattern path();

    void handle(HttpServletRequest request, HttpServletResponse response,
                AuthenticationService.Session session, Matcher match) throws IOException;
}
