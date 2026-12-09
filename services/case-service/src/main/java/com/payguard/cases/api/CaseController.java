package com.payguard.cases.api;

import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.cases.api.dto.CaseResponse;
import com.payguard.cases.api.dto.CaseStats;
import com.payguard.cases.api.dto.DecisionRequests;
import com.payguard.cases.audit.AuditEntry;
import com.payguard.cases.audit.AuditService;
import com.payguard.cases.domain.CasePriority;
import com.payguard.cases.domain.CaseStatus;
import com.payguard.cases.service.CaseService;
import com.payguard.platform.security.Roles;
import com.payguard.platform.web.PageResponse;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/cases")
@PreAuthorize(Roles.IS_STAFF)
@Tag(name = "Cases", description = "Fraud review queue for analysts")
public class CaseController {

    private final CaseService cases;
    private final AuditService audit;

    public CaseController(CaseService cases, AuditService audit) {
        this.cases = cases;
        this.audit = audit;
    }

    @GetMapping
    @Operation(summary = "Review queue, most urgent first")
    public PageResponse<CaseResponse> search(@RequestParam(required = false) CaseStatus status,
                                             @RequestParam(required = false) CasePriority priority,
                                             @RequestParam(required = false) String assignee,
                                             @RequestParam(required = false) Integer page,
                                             @RequestParam(required = false) Integer size) {
        return cases.search(status, priority, assignee, PageResponse.page(page), PageResponse.size(size));
    }

    @GetMapping("/stats")
    @Operation(summary = "Queue KPIs")
    public CaseStats stats() {
        return cases.stats();
    }

    @GetMapping("/{id}")
    @Operation(summary = "Case details with the model's reasons")
    public CaseResponse get(@PathVariable UUID id) {
        return cases.get(id);
    }

    @GetMapping("/by-payment/{paymentId}")
    @Operation(summary = "The case opened for a payment")
    public CaseResponse byPayment(@PathVariable UUID paymentId) {
        return cases.byPayment(paymentId);
    }

    @PostMapping("/{id}/assign")
    @Operation(summary = "Assign the case (defaults to the caller)")
    public CaseResponse assign(@PathVariable UUID id,
                               @Valid @RequestBody(required = false) DecisionRequests.Assign request) {
        return cases.assign(id, request == null ? null : request.assignee());
    }

    @PostMapping("/{id}/approve")
    @Operation(summary = "Approve the payment (resumes settlement)")
    public CaseResponse approve(@PathVariable UUID id, @Valid @RequestBody DecisionRequests.Approve request) {
        return cases.decide(id, true, request.note(), false);
    }

    @PostMapping("/{id}/decline")
    @Operation(summary = "Decline the payment (releases the hold); optionally confirm fraud for model feedback")
    public CaseResponse decline(@PathVariable UUID id, @Valid @RequestBody DecisionRequests.Decline request) {
        return cases.decide(id, false, request.note(), request.confirmedFraud());
    }

    @GetMapping("/{id}/audit")
    @Operation(summary = "Audit trail of the case")
    public List<AuditEntry> auditTrail(@PathVariable UUID id) {
        return audit.forEntity("CASE", id.toString());
    }
}
