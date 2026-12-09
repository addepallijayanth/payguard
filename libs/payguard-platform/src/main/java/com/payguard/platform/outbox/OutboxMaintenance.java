package com.payguard.platform.outbox;

import java.time.Instant;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Housekeeping: deletes published outbox rows and processed-event markers older than the retention period.
 * In CDC mode (relay disabled) rows are never marked published, so they are removed by age alone.
 */
@Component
public class OutboxMaintenance {

    private static final Logger log = LoggerFactory.getLogger(OutboxMaintenance.class);

    private final JdbcClient jdbc;
    private final OutboxProperties properties;

    public OutboxMaintenance(JdbcClient jdbc, OutboxProperties properties) {
        this.jdbc = jdbc;
        this.properties = properties;
    }

    @Scheduled(cron = "${payguard.outbox.cleanup-cron:0 */15 * * * *}")
    public void purge() {
        Instant cutoff = Instant.now().minus(properties.retention());
        String outboxSql = properties.relayEnabled()
                ? "DELETE FROM outbox_event WHERE published_at IS NOT NULL AND published_at < :cutoff"
                : "DELETE FROM outbox_event WHERE created_at < :cutoff";
        int outbox = jdbc.sql(outboxSql).param("cutoff", java.sql.Timestamp.from(cutoff)).update();
        int markers = jdbc.sql("DELETE FROM processed_event WHERE processed_at < :cutoff")
                .param("cutoff", java.sql.Timestamp.from(cutoff.minus(properties.retention())))
                .update();
        if (outbox + markers > 0) {
            log.info("Outbox maintenance removed {} outbox rows and {} processed-event markers", outbox, markers);
        }
    }
}
