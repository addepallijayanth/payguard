package com.payguard.cases.api;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.cases.audit.AuditEntry;
import com.payguard.cases.audit.AuditService;
import com.payguard.cases.audit.AuditVerifyResult;
import com.payguard.platform.security.Roles;
import com.payguard.platform.web.PageResponse;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/audit")
@PreAuthorize(Roles.IS_ADMIN)
@Tag(name = "Audit", description = "Tamper-evident audit log")
public class AuditController {

    private final AuditService audit;

    public AuditController(AuditService audit) {
        this.audit = audit;
    }

    @GetMapping
    @Operation(summary = "Search the audit log, newest first")
    public PageResponse<AuditEntry> search(@RequestParam(required = false) String entityId,
                                           @RequestParam(required = false) Integer page,
                                           @RequestParam(required = false) Integer size) {
        return audit.search(entityId, PageResponse.page(page), PageResponse.size(size));
    }

    @GetMapping("/verify")
    @Operation(summary = "Recompute the hash chain and report the first tampered entry, if any")
    public AuditVerifyResult verify() {
        return audit.verify();
    }
}
