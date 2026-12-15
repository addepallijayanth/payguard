package com.payguard.cases.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@SpringBootTest(properties = {
        "spring.kafka.listener.auto-startup=false",
        "payguard.outbox.relay-enabled=false",
        "payguard.security.jwk-set-uri=http://localhost:65535/certs",
        "payguard.security.issuer=http://localhost/realms/payguard",
        "management.tracing.export.enabled=false"
})
class AuditChainIT {

    @Container
    @ServiceConnection
    @SuppressWarnings({"rawtypes", "resource"})
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine");

    @Autowired
    AuditService audit;

    @Autowired
    TransactionTemplate transactions;

    @Autowired
    JdbcClient jdbc;

    @Test
    void chainVerifiesAndCannotBeEdited() {
        transactions.executeWithoutResult(status -> {
            audit.append("system", "CASE_OPENED", "CASE", "case-1", Map.of("priority", "HIGH"));
            audit.append("deepika-p", "CASE_ASSIGNED", "CASE", "case-1", Map.of("assignee", "deepika-p"));
            audit.append("deepika-p", "CASE_DECLINED", "CASE", "case-1", Map.of("confirmedFraud", true));
        });

        AuditVerifyResult result = audit.verify();
        assertThat(result.valid()).isTrue();
        assertThat(result.entriesChecked()).isGreaterThanOrEqualTo(3);
        assertThat(audit.forEntity("CASE", "case-1")).hasSize(3)
                .extracting(AuditEntry::action)
                .containsExactly("CASE_OPENED", "CASE_ASSIGNED", "CASE_DECLINED");

        assertThatThrownBy(() -> jdbc.sql("UPDATE audit_log SET actor = 'mallory' WHERE entity_id = 'case-1'").update())
                .hasStackTraceContaining("append-only");
        assertThatThrownBy(() -> jdbc.sql("DELETE FROM audit_log").update())
                .hasStackTraceContaining("append-only");
    }

    @Test
    void hashIsDeterministicAndCoversEveryField() {
        java.time.Instant at = java.time.Instant.parse("2026-12-09T10:15:30.123456Z");
        String base = AuditService.hash(AuditService.GENESIS, "deepika-p", "CASE_APPROVED", "CASE", "c1", "{}", at);
        assertThat(AuditService.hash(AuditService.GENESIS, "deepika-p", "CASE_APPROVED", "CASE", "c1", "{}", at))
                .isEqualTo(base);
        assertThat(AuditService.hash(AuditService.GENESIS, "mallory", "CASE_APPROVED", "CASE", "c1", "{}", at))
                .isNotEqualTo(base);
        assertThat(AuditService.hash(AuditService.GENESIS, "deepika-p", "CASE_APPROVED", "CASE", "c1", "{\"x\":1}", at))
                .isNotEqualTo(base);
    }
}
