package com.payguard.payment.api;

import java.net.URI;
import java.util.UUID;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.payment.api.dto.CreatePaymentRequest;
import com.payguard.payment.api.dto.PaymentResponse;
import com.payguard.payment.api.dto.PaymentStats;
import com.payguard.payment.domain.PaymentStatus;
import com.payguard.payment.service.PaymentCommandService;
import com.payguard.payment.service.PaymentQueryService;
import com.payguard.platform.security.Roles;
import com.payguard.platform.web.PageResponse;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/payments")
@Tag(name = "Payments", description = "Create and track payments")
public class PaymentController {

    public static final String IDEMPOTENCY_KEY = "Idempotency-Key";
    public static final String IDEMPOTENCY_REPLAYED = "Idempotency-Replayed";

    private final PaymentCommandService commands;
    private final PaymentQueryService queries;

    public PaymentController(PaymentCommandService commands, PaymentQueryService queries) {
        this.commands = commands;
        this.queries = queries;
    }

    @PostMapping
    @PreAuthorize(Roles.IS_CUSTOMER)
    @Operation(summary = "Create a payment (asynchronous: 202 Accepted, then follow its status)",
            description = "Retrying with the same Idempotency-Key returns the original response and never creates "
                    + "a second payment.")
    public ResponseEntity<PaymentResponse> create(
            @Parameter(description = "Unique per payment attempt, 8-64 chars") @RequestHeader(IDEMPOTENCY_KEY)
            String idempotencyKey,
            @Valid @RequestBody CreatePaymentRequest request,
            HttpServletRequest http) {
        PaymentCommandService.CreateResult result = commands.create(idempotencyKey, request, http.getRemoteAddr());
        return ResponseEntity.accepted()
                .location(URI.create("/api/payments/" + result.payment().id()))
                .header(IDEMPOTENCY_REPLAYED, String.valueOf(result.replayed()))
                .body(result.payment());
    }

    @GetMapping("/{id}")
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "A payment with its status timeline (owner or staff)")
    public PaymentResponse get(@PathVariable UUID id) {
        return queries.get(id);
    }

    @GetMapping
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "List payments, newest first (customers see only their own)")
    public PageResponse<PaymentResponse> list(@RequestParam(required = false) UUID accountId,
                                              @RequestParam(required = false) PaymentStatus status,
                                              @RequestParam(required = false) String customerId,
                                              @RequestParam(required = false) Integer page,
                                              @RequestParam(required = false) Integer size) {
        return queries.list(accountId, status, customerId, PageResponse.page(page), PageResponse.size(size));
    }

    @GetMapping("/stats")
    @PreAuthorize(Roles.IS_STAFF)
    @Operation(summary = "KPIs for the analyst dashboard")
    public PaymentStats stats(@RequestParam(defaultValue = "60") int minutes) {
        return queries.stats(minutes);
    }
}
