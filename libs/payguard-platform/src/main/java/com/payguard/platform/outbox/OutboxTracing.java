package com.payguard.platform.outbox;

import java.util.concurrent.Callable;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import io.micrometer.tracing.Span;
import io.micrometer.tracing.TraceContext;
import io.micrometer.tracing.Tracer;

/**
 * Keeps one distributed trace across the outbox hop. The W3C {@code traceparent} of the business transaction is
 * stored with the outbox row; the relay later publishes inside a child span of that context, so Jaeger/Tempo shows
 * HTTP request → DB commit → Kafka → consumer as a single trace even though a scheduler thread sends the record.
 */
@Component
public class OutboxTracing {

    private static final Logger log = LoggerFactory.getLogger(OutboxTracing.class);

    private final ObjectProvider<Tracer> tracerProvider;

    public OutboxTracing(ObjectProvider<Tracer> tracerProvider) {
        this.tracerProvider = tracerProvider;
    }

    /** The current span as a W3C traceparent header value, or null if there is no active trace. */
    public String currentTraceparent() {
        Tracer tracer = tracerProvider.getIfAvailable();
        if (tracer == null) {
            return null;
        }
        Span span = tracer.currentSpan();
        if (span == null) {
            return null;
        }
        TraceContext context = span.context();
        String flags = Boolean.FALSE.equals(context.sampled()) ? "00" : "01";
        return "00-" + context.traceId() + "-" + context.spanId() + "-" + flags;
    }

    /** Runs {@code work} inside a new span whose parent is the stored traceparent (or without tracing). */
    public <T> T inChildSpan(String traceparent, String spanName, Callable<T> work) throws Exception {
        Tracer tracer = tracerProvider.getIfAvailable();
        TraceContext parent = parse(tracer, traceparent);
        if (tracer == null || parent == null) {
            return work.call();
        }
        Span span = tracer.spanBuilder().setParent(parent).name(spanName).start();
        try (Tracer.SpanInScope ignored = tracer.withSpan(span)) {
            return work.call();
        } catch (Exception e) {
            span.error(e);
            throw e;
        } finally {
            span.end();
        }
    }

    private TraceContext parse(Tracer tracer, String traceparent) {
        if (tracer == null || traceparent == null) {
            return null;
        }
        String[] parts = traceparent.split("-");
        if (parts.length != 4 || parts[1].length() != 32 || parts[2].length() != 16) {
            return null;
        }
        try {
            return tracer.traceContextBuilder()
                    .traceId(parts[1])
                    .spanId(parts[2])
                    .sampled("01".equals(parts[3]))
                    .build();
        } catch (RuntimeException e) {
            log.debug("Ignoring unparseable traceparent {}", traceparent, e);
            return null;
        }
    }
}
