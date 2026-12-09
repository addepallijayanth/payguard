package com.payguard.platform.web;

import java.net.URI;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;

/** Builds RFC 9457 problem+json responses with PayGuard's extra members ({@code code}, {@code correlationId}). */
public final class ProblemDetails {

    private static final String TYPE_BASE = "https://payguard.dev/problems/";

    private ProblemDetails() {
    }

    public static ResponseEntity<ProblemDetail> of(HttpStatus status, String code, String detail, String path) {
        return of(status, code, detail, path, null);
    }

    public static ResponseEntity<ProblemDetail> of(HttpStatus status, String code, String detail, String path,
                                                   List<Map<String, String>> fieldErrors) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(status.getReasonPhrase());
        problem.setType(URI.create(TYPE_BASE + code.toLowerCase(Locale.ROOT).replace('_', '-')));
        if (path != null) {
            problem.setInstance(URI.create(path));
        }
        problem.setProperty("code", code);
        String correlationId = CorrelationIdFilter.current();
        if (correlationId != null) {
            problem.setProperty("correlationId", correlationId);
        }
        if (fieldErrors != null && !fieldErrors.isEmpty()) {
            problem.setProperty("errors", fieldErrors);
        }
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(problem);
    }
}
