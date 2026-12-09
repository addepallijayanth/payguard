package com.payguard.platform.outbox;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Idempotent consumer. Kafka delivers at-least-once, so the same event can arrive twice (rebalance, retry, relay
 * restart). Recording the event id in the SAME transaction as the business change makes the second delivery a
 * no-op: if the transaction rolls back, the marker rolls back too and the retry is processed normally.
 */
@Component
public class ProcessedEventStore {

    private final JdbcClient jdbc;

    public ProcessedEventStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Returns true the first time this consumer sees the event, false for duplicates. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean markProcessed(String consumerGroup, String eventId) {
        int inserted = jdbc.sql("""
                        INSERT INTO processed_event (consumer_group, event_id)
                        VALUES (:consumerGroup, :eventId)
                        ON CONFLICT DO NOTHING
                        """)
                .param("consumerGroup", consumerGroup)
                .param("eventId", eventId)
                .update();
        return inserted == 1;
    }
}
