package dev.yeomoa;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Component;

@Component
final class JsonRequestBody {
    private static final int MAX_BYTES = 16384;
    private static final String INPUT_ATTRIBUTE = "yeomoa.jsonInput";
    private final FileStorage storage;

    JsonRequestBody(FileStorage storage) {
        this.storage = storage;
    }

    byte[] read(HttpServletRequest request) throws IOException {
        if (request.getContentLengthLong() > MAX_BYTES) throw tooLarge();
        InputCycle input = (InputCycle) request.getAttribute(INPUT_ATTRIBUTE);
        if (input == null) {
            storage.hook.accept("jsonInput");
            input = new InputCycle(request, (HttpServletResponse) request.getAttribute("yeomoa.response"));
            request.setAttribute(INPUT_ATTRIBUTE, input);
            input.start();
            throw new Pending();
        }
        return input.body();
    }

    private static DomainFailure tooLarge() {
        return new DomainFailure(413, "BODY_TOO_LARGE", "입력이 너무 커요.");
    }

    static final class Pending extends RuntimeException {
        Pending() { super(null, null, false, false); }
    }

    private static final class InputCycle implements ReadListener, AsyncListener {
        private final HttpServletRequest request;
        private final HttpServletResponse response;
        private final WebConfiguration.RequestBudget budget;
        private final byte[] bytes = new byte[MAX_BYTES + 1];
        private AsyncContext async;
        private ServletInputStream stream;
        private int size;
        private boolean finished, dispatched, closed;
        private DomainFailure failure;

        InputCycle(HttpServletRequest request, HttpServletResponse response) {
            this.request = request;
            this.response = response;
            budget = (WebConfiguration.RequestBudget) request.getAttribute(WebConfiguration.RequestBudget.ATTRIBUTE);
        }

        void start() throws IOException {
            budget.check();
            async = request.startAsync();
            async.addListener(this);
            async.setTimeout(Math.max(1, TimeUnit.NANOSECONDS.toMillis(budget.remaining())));
            stream = request.getInputStream();
            stream.setReadListener(this);
        }

        @Override public synchronized void onDataAvailable() throws IOException {
            if (finished) return;
            try {
                while (stream.isReady() && !stream.isFinished()) {
                    budget.check();
                    int n = stream.read(bytes, size, bytes.length - size);
                    if (n < 0) break;
                    size += n;
                    if (size > MAX_BYTES) {
                        fail(tooLarge());
                        return;
                    }
                }
            } catch (DomainFailure e) {
                fail(e);
            }
        }

        @Override public synchronized void onAllDataRead() throws IOException {
            if (finished) return;
            try {
                budget.check();
                finished = true;
                dispatched = true;
                async.dispatch();
            } catch (DomainFailure e) {
                fail(e);
            }
        }

        synchronized byte[] body() {
            budget.check();
            if (failure != null) throw failure;
            if (!dispatched) throw new IllegalStateException("Input not complete");
            return Arrays.copyOf(bytes, size);
        }

        private void fail(DomainFailure e) throws IOException {
            if (closed) return;
            closed = true;
            finished = true;
            failure = e;
            budget.aborted = true;
            Arrays.fill(bytes, (byte) 0);
            try {
                response.setHeader("Connection", "close");
                ApiErrorAdvice.write(response, e, false);
            } finally {
                async.complete();
            }
        }

        @Override public synchronized void onTimeout(AsyncEvent event) throws IOException {
            fail(WebConfiguration.RequestBudget.timeout());
        }

        @Override public synchronized void onError(Throwable cause) {
            try {
                fail(new DomainFailure(500, "INTERNAL", "저장소 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요."));
            } catch (IOException disconnected) {
                // Completion still releases the container's input cycle.
            }
        }

        @Override public void onError(AsyncEvent event) { onError(event.getThrowable()); }

        @Override public synchronized void onComplete(AsyncEvent event) {
            finished = true;
            closed = true;
            Arrays.fill(bytes, (byte) 0);
            request.removeAttribute(INPUT_ATTRIBUTE);
        }

        @Override public void onStartAsync(AsyncEvent event) {
            throw new IllegalStateException("Only one input cycle is supported");
        }
    }
}
