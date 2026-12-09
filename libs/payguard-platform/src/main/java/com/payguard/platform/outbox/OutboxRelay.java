package com.payguard.platform.outbox;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.header.internals.RecordHeader;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import com.payguard.events.EventTypes;
import com.payguard.platform.kafka.HeaderValues;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;

/**
 * Polling outbox relay. Each poll locks a batch of unpublished rows with {@code FOR UPDATE SKIP LOCKED}, so several
 * service instances can relay in parallel without double-publishing, sends them to Kafka (waiting for broker acks)
 * and marks them published in the same transaction. Delivery is at-least-once; consumers are idempotent.
 * Disabled when Debezium CDC streams the outbox table from the WAL instead.
 */
@Component
@ConditionalOnProperty(prefix = "payguard.outbox", name = "relay-enabled", havingValue = "true", matchIfMissing = true)
public class OutboxRelay {

    private static final Logger log = LoggerFactory.getLogger(OutboxRelay.class);

    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final KafkaTemplate<String, String> kafka;
    private final OutboxTracing tracing;
    private final OutboxProperties properties;
    private final Counter published;
    private final Counter failures;

    public OutboxRelay(JdbcClient jdbc, TransactionTemplate transactions, KafkaTemplate<String, String> kafka,
                       OutboxTracing tracing, OutboxProperties properties, MeterRegistry meters) {
        this.jdbc = jdbc;
        this.transactions = transactions;
        this.kafka = kafka;
        this.tracing = tracing;
        this.properties = properties;
        this.published = Counter.builder("payguard.outbox.published")
                .description("Outbox events published to Kafka").register(meters);
        this.failures = Counter.builder("payguard.outbox.publish.failures")
                .description("Outbox publish attempts that failed").register(meters);
        Gauge.builder("payguard.outbox.pending", this, OutboxRelay::pendingCount)
                .description("Outbox events waiting to be published").register(meters);
    }

    @Scheduled(fixedDelayString = "${payguard.outbox.poll-interval-ms:100}", initialDelay = 2_000)
    public void relay() {
        Integer sent;
        do {
            sent = transactions.execute(status -> publishBatch());
        } while (sent != null && sent == properties.batchSize());
    }

    /** Publishes one batch; returns the number of rows published (a short batch ends the loop). */
    int publishBatch() {
        List<OutboxRow> rows = jdbc.sql("""
                        SELECT id, topic, message_key, event_type, CAST(payload AS text) AS payload, traceparent
                        FROM outbox_event
                        WHERE published_at IS NULL
                        ORDER BY created_at, id
                        LIMIT :limit
                        FOR UPDATE SKIP LOCKED
                        """)
                .param("limit", properties.batchSize())
                .query((rs, rowNum) -> new OutboxRow(
                        rs.getObject("id", UUID.class),
                        rs.getString("topic"),
                        rs.getString("message_key"),
                        rs.getString("event_type"),
                        rs.getString("payload"),
                        rs.getString("traceparent")))
                .list();
        if (rows.isEmpty()) {
            return 0;
        }

        List<UUID> sentIds = new ArrayList<>(rows.size());
        for (OutboxRow row : rows) {
            try {
                tracing.inChildSpan(row.traceparent(), "outbox publish " + row.eventType(), () -> send(row));
                sentIds.add(row.id());
            } catch (Exception e) {
                if (e instanceof InterruptedException) {
                    Thread.currentThread().interrupt();
                }
                failures.increment();
                log.warn("Outbox publish failed for event {} ({}): {}", row.id(), row.eventType(), e.toString());
                jdbc.sql("UPDATE outbox_event SET attempts = attempts + 1, last_error = :error WHERE id = :id")
                        .param("error", truncate(e.toString()))
                        .param("id", row.id())
                        .update();
                break; // stop to preserve ordering; the rest is retried on the next poll
            }
        }

        if (!sentIds.isEmpty()) {
            jdbc.sql("UPDATE outbox_event SET published_at = now(), attempts = attempts + 1 WHERE id IN (:ids)")
                    .param("ids", sentIds)
                    .update();
            published.increment(sentIds.size());
        }
        return sentIds.size() == rows.size() ? rows.size() : -1;
    }

    private Object send(OutboxRow row) throws Exception {
        RecordHeaders headers = new RecordHeaders();
        headers.add(new RecordHeader(EventTypes.HEADER_EVENT_TYPE, HeaderValues.bytes(row.eventType())));
        headers.add(new RecordHeader(EventTypes.HEADER_EVENT_ID, HeaderValues.bytes(row.id().toString())));
        ProducerRecord<String, String> record =
                new ProducerRecord<>(row.topic(), null, row.key(), row.payload(), headers);
        return kafka.send(record).get(10, TimeUnit.SECONDS);
    }

    double pendingCount() {
        try {
            Long count = jdbc.sql("SELECT count(*) FROM outbox_event WHERE published_at IS NULL")
                    .query(Long.class).single();
            return count == null ? 0 : count;
        } catch (RuntimeException e) {
            return Double.NaN;
        }
    }

    private static String truncate(String value) {
        return value.length() <= 2_000 ? value : value.substring(0, 2_000);
    }

    record OutboxRow(UUID id, String topic, String key, String eventType, String payload, String traceparent) {
    }
}
