package com.payguard.cases.audit;

import java.time.Instant;
import java.util.Map;

public record AuditEntry(
        long id,
        String actor,
        String action,
        String entityType,
        String entityId,
        Map<String, Object> details,
        Instant occurredAt,
        String prevHash,
        String hash) {
}
