package dev.yeomoa;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice
class ApiErrorAdvice {
    @ExceptionHandler(Exception.class)
    void error(Exception e, HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (response.isCommitted()) return;
        DomainFailure failure = e instanceof DomainFailure d ? d
            : DomainFailure.internal();
        write(response, failure, request.getMethod().equals("HEAD"));
    }

    static void containerError(HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (request.getDispatcherType() != DispatcherType.ERROR) throw DomainFailure.notFound();
        Object code = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
        int status = code instanceof Integer i && i >= 400 && i < 600 ? i : 500;
        DomainFailure failure = switch (status) {
            case 408 -> DomainFailure.uploadTimeout();
            case 404 -> DomainFailure.notFound();
            default -> new DomainFailure(status, "INTERNAL", "요청 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.");
        };
        write(response, failure, request.getMethod().equals("HEAD"));
    }

    static void write(HttpServletResponse response, DomainFailure failure, boolean head) throws IOException {
        if (response.isCommitted()) return;
        response.resetBuffer();
        response.setStatus(failure.status);
        response.setHeader("Cache-Control", "no-store");
        response.setContentType("application/json; charset=utf-8");
        byte[] bytes = MutationService.json(Map.of("error", Map.of("code", failure.code, "message", failure.getMessage())))
            .getBytes(StandardCharsets.UTF_8);
        response.setContentLengthLong(head ? 0 : bytes.length);
        if (!head) response.getOutputStream().write(bytes);
    }
}
