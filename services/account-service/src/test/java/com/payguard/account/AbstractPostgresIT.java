package com.payguard.account;

import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Boots the real application against a throw-away PostgreSQL (Flyway applies the real migrations and triggers).
 * Singleton-container pattern: one database for every IT class, matching Spring's cached application context.
 * Kafka listeners and the outbox relay are switched off: these tests exercise the ledger, not the messaging.
 */
@SpringBootTest(properties = {
        "spring.kafka.listener.auto-startup=false",
        "payguard.outbox.relay-enabled=false",
        "payguard.security.jwk-set-uri=http://localhost:65535/certs",
        "payguard.security.issuer=http://localhost/realms/payguard",
        "payguard.ledger.reconcile-interval-ms=3600000",
        "management.tracing.export.enabled=false"
})
public abstract class AbstractPostgresIT {

    @ServiceConnection
    @SuppressWarnings({"rawtypes", "resource"})
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine");

    static {
        POSTGRES.start();
    }
}
