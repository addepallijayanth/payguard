package com.payguard.account.api;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.account.ledger.LedgerIntegrityReport;
import com.payguard.account.ledger.LedgerIntegrityService;
import com.payguard.platform.security.Roles;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/ledger")
@Tag(name = "Ledger", description = "Reconciliation")
public class LedgerController {

    private final LedgerIntegrityService integrity;

    public LedgerController(LedgerIntegrityService integrity) {
        this.integrity = integrity;
    }

    @GetMapping("/integrity")
    @PreAuthorize(Roles.IS_STAFF)
    @Operation(summary = "Run a reconciliation now: the ledger must net to zero and match every balance")
    public LedgerIntegrityReport integrity() {
        return integrity.check();
    }
}
