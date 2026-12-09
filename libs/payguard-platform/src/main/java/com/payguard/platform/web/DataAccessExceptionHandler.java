package com.payguard.platform.web;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * Persistence conflicts become 409s. Kept separate from {@link GlobalExceptionHandler} so services without
 * spring-tx on the classpath can still use the global handler. Ordered first so it wins over the catch-all.
 */
@RestControllerAdvice
@Order(Ordered.HIGHEST_PRECEDENCE)
@ConditionalOnClass(name = "org.springframework.dao.DataAccessException")
public class DataAccessExceptionHandler {

    @ExceptionHandler({OptimisticLockingFailureException.class, PessimisticLockingFailureException.class})
    ResponseEntity<ProblemDetail> handleConcurrentUpdate(RuntimeException ex, HttpServletRequest request) {
        return ProblemDetails.of(HttpStatus.CONFLICT, "CONCURRENT_MODIFICATION",
                "The resource was changed by someone else. Reload and try again.", request.getRequestURI());
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    ResponseEntity<ProblemDetail> handleIntegrity(DataIntegrityViolationException ex, HttpServletRequest request) {
        return ProblemDetails.of(HttpStatus.CONFLICT, "DATA_CONFLICT",
                "The request conflicts with existing data", request.getRequestURI());
    }
}
