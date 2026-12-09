package com.payguard.platform.outbox;

import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.events.EventEnvelope;
import com.payguard.platform.kafka.EventMapper;

/**
 * Transactional outbox writer. The event row is inserted in the SAME database transaction as the business change
 * ({@link Propagation#MANDATORY} enforces that), so a crash can never leave "saved but not published" or
 * "published but not saved". {@link OutboxRelay} (or Debezium CDC) publishes the rows to Kafka afterwards.
 */
@Component
public class OutboxPublisher {

    private final JdbcClient jdbc;
    private final EventMapper events;
    private final OutboxTracing tracing;

    public OutboxPublisher(JdbcClient jdbc, EventMapper events, OutboxTracing tracing) {
        this.jdbc = jdbc;
        this.events = events;
        this.tracing = tracing;
    }

    /**
     * Records an event for publication.
     *
     * @param topic         destination topic
     * @param key           Kafka message key (decides the partition, hence ordering)
     * @param eventType     envelope event type
     * @param aggregateId   aggregate id (payment id)
     * @param correlationId flow id (payment id)
     * @param causationId   id of the event that caused this one, may be null
     * @param payload       payload record
     * @return the envelope that will be published
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public EventEnvelope publish(String topic, String key, String eventType, String aggregateId, String correlationId,
                                 String causationId, Object payload) {
        EventEnvelope envelope = events.newEnvelope(eventType, aggregateId, correlationId, causationId, payload);
        jdbc.sql("""
                        INSERT INTO outbox_event (id, topic, message_key, event_type, aggregate_id, payload, traceparent)
                        VALUES (:id, :topic, :key, :eventType, :aggregateId, CAST(:payload AS jsonb), :traceparent)
                        """)
                .param("id", UUID.fromString(envelope.eventId()))
                .param("topic", topic)
                .param("key", key)
                .param("eventType", eventType)
                .param("aggregateId", aggregateId)
                .param("payload", events.toJson(envelope))
                .param("traceparent", tracing.currentTraceparent())
                .update();
        return envelope;
    }
}
