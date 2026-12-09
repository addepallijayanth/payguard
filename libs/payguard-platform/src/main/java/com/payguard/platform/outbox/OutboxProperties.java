package com.payguard.platform.outbox;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Outbox relay settings.
 *
 * @param relayEnabled   false when Debezium CDC publishes the outbox instead (compose profile "cdc")
 * @param pollIntervalMs delay between relay polls
 * @param batchSize      rows locked and published per transaction
 * @param retention      how long published rows (and processed-event markers) are kept
 */
@ConfigurationProperties(prefix = "payguard.outbox")
public record OutboxProperties(
        @DefaultValue("true") boolean relayEnabled,
        @DefaultValue("100") long pollIntervalMs,
        @DefaultValue("100") int batchSize,
        @DefaultValue("7d") Duration retention) {
}
