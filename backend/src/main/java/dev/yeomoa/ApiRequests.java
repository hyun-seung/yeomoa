package dev.yeomoa;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
final class ApiRequests {
    private final AuthenticationService auth;
    private final MutationService mutations;
    private final JsonRequestBody input;
    private final JsonMapper json = JsonMapper.builder()
        .enable(tools.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();

    ApiRequests(AuthenticationService auth, MutationService mutations, JsonRequestBody input) {
        this.auth = auth;
        this.mutations = mutations;
        this.input = input;
    }

    Object body(HttpServletRequest request) throws IOException {
        String type = request.getContentType();
        if (type == null || !type.matches("(?is)^application/json(?:\\s*;.*)?$")) {
            throw new DomainFailure(415, "JSON_REQUIRED", "JSON 요청이 필요해요.");
        }
        byte[] bytes = input.read(request);
        try {
            return json.readValue(new String(bytes, StandardCharsets.UTF_8), Object.class);
        } catch (tools.jackson.core.JacksonException e) {
            throw new DomainFailure(400, "INVALID_JSON", "입력 형식을 확인해 주세요.");
        }
    }

    MutationService.Reply mutate(HttpServletRequest request, AuthenticationService.Session session, Object raw,
                                 Runnable authorize, Supplier<MutationService.Reply> action) {
        return mutations.mutate(session, request.getHeader("Idempotency-Key"), request.getMethod(),
            request.getRequestURI(), raw, authorize, action);
    }

    <T> T read(AuthenticationService.Session session, Supplier<T> action) {
        return mutations.transaction(() -> {
            auth.current(session, true, false);
            return action.get();
        });
    }
}
