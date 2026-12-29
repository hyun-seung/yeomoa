package dev.yeomoa;

import jakarta.servlet.http.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

@Component
final class StaticAssets {
    void serve(String path, String method, HttpServletRequest request, HttpServletResponse response) throws IOException {
        String resource = switch (path) {
            case "/", "/index.html" -> "static/index.html";
            case "/app.css" -> "static/app.css";
            case "/collaboration.css" -> "static/collaboration.css";
            case "/planning.css" -> "static/planning.css";
            case "/travel.css" -> "static/travel.css";
            case "/presentation.js" -> "static/presentation.js";
            case "/reminders.js" -> "static/reminders.js";
            case "/preparation.js" -> "static/preparation.js";
            case "/pending.js" -> "static/pending.js";
            case "/itinerary.js" -> "static/itinerary.js";
            case "/home.js" -> "static/home.js";
            case "/travel.js" -> "static/travel.js";
            case "/dialogs.js" -> "static/dialogs.js";
            case "/history.js" -> "static/history.js";
            case "/invitations.js" -> "static/invitations.js";
            case "/members.js" -> "static/members.js";
            case "/attachments.js" -> "static/attachments.js";
            case "/reservations.js" -> "static/reservations.js";
            case "/places.js" -> "static/places.js";
            case "/auth.js" -> "static/auth.js";
            case "/place-view.js" -> "static/place-view.js";
            case "/trip-view.js" -> "static/trip-view.js";
            case "/trip-forms.js" -> "static/trip-forms.js";
            case "/conflicts.js" -> "static/conflicts.js";
            case "/permissions.js" -> "static/permissions.js";
            case "/app-shell.js" -> "static/app-shell.js";
            case "/trip-screens.js" -> "static/trip-screens.js";
            case "/trip-list.js" -> "static/trip-list.js";
            case "/account.js" -> "static/account.js";
            case "/navigation.js" -> "static/navigation.js";
            case "/session.js" -> "static/session.js";
            case "/app.js" -> "static/app.js";
            case "/export.html" -> "static/export.html";
            case "/expenses.html" -> "static/expenses.html";
            case "/export.css" -> "static/export.css";
            case "/expenses.css" -> "static/expenses.css";
            case "/export.js" -> "static/export.js";
            case "/expense-export.js" -> "static/expense-export.js";
            case "/expense-split.js" -> "static/expense-split.js";
            case "/expense-view.js" -> "static/expense-view.js";
            case "/expenses.js" -> "static/expenses.js";
            case "/atlas.html" -> "static/atlas.html";
            case "/atlas.css" -> "static/atlas.css";
            case "/atlas-regions.js" -> "static/atlas-regions.js";
            case "/atlas-map.js" -> "static/atlas-map.js";
            case "/atlas.js" -> "static/atlas.js";
            case "/atlas-geo.js" -> "static/atlas-geo.js";
            case "/maps.js" -> "static/maps.js";
            case "/offline.html" -> "static/offline.html";
            case "/offline.js" -> "static/offline.js";
            case "/sw.js" -> "static/sw.js";
            case "/tokyo.webp" -> "static/tokyo.webp";
            case "/sky.webp" -> "static/sky.webp";
            case "/places.webp" -> "static/places.webp";
            case "/assets/brand/yeomoa-icon.png" -> "static/assets/brand/yeomoa-icon.png";
            default -> null;
        };
        if (resource == null || !List.of("GET", "HEAD").contains(method)) throw DomainFailure.notFound();

        ClassPathResource file = new ClassPathResource(resource);
        response.setHeader("Cache-Control", "no-store");
        if (resource.endsWith(".html")) {
            serveHtml(file, method, request, response);
            return;
        }
        response.setContentType(resource.endsWith(".css") ? "text/css; charset=utf-8"
            : resource.endsWith(".js") ? "text/javascript; charset=utf-8"
            : resource.endsWith(".webp") ? "image/webp" : "image/png");
        response.setContentLengthLong(file.contentLength());
        if (!method.equals("HEAD")) {
            try (InputStream input = file.getInputStream()) {
                input.transferTo(response.getOutputStream());
            }
        }
    }

    private void serveHtml(ClassPathResource file, String method, HttpServletRequest request, HttpServletResponse response) throws IOException {
        String nonce = Objects.toString(request.getAttribute("yeomoa.nonce"), "");
        String html = file.getContentAsString(StandardCharsets.UTF_8)
            .replace("<!--maps-script-->", "<script src=\"maps.js\" defer></script>");
        if (!nonce.isEmpty()) {
            html = html.replace("<script ", "<script nonce=\"" + nonce + "\" ")
                .replace("</head>", "<style nonce=\"" + nonce + "\"></style></head>");
        }
        byte[] bytes = html.getBytes(StandardCharsets.UTF_8);
        response.setContentType("text/html; charset=utf-8");
        response.setContentLengthLong(bytes.length);
        if (!method.equals("HEAD")) response.getOutputStream().write(bytes);
    }
}
