package com.payguard.events;

import java.time.Instant;
import java.util.Objects;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * CloudEvents-inspired envelope written as the Kafka record value (UTF-8 JSON).
 * Unknown fields are ignored (tolerant reader), so producers can add fields without breaking consumers.
 *
 * @param eventId       unique id of this event (UUIDv7), used for idempotent consumption
 * @param eventType     one of {@link EventTypes}
 * @param eventVersion  schema version of the payload (starts at 1)
 * @param occurredAt    when the producing service recorded the event
 * @param source        producing service name
 * @param correlationId id that ties a whole business flow together (the payment id)
 * @param causationId   event id that caused this event, or null for the first event of a flow
 * @param aggregateId   id of the aggregate the event belongs to (the payment id)
 * @param payload       event-specific body; a record when producing, a Map when consuming
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record EventEnvelope(
        String eventId,
        String eventType,
        int eventVersion,
        Instant occurredAt,
        String source,
        String correlationId,
        String causationId,
        String aggregateId,
        Object payload) {

    public EventEnvelope {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(eventType, "eventType");
        Objects.requireNonNull(occurredAt, "occurredAt");
        Objects.requireNonNull(source, "source");
        Objects.requireNonNull(correlationId, "correlationId");
        Objects.requireNonNull(aggregateId, "aggregateId");
        Objects.requireNonNull(payload, "payload");
        if (eventVersion < 1) {
            throw new IllegalArgumentException("eventVersion must be >= 1");
        }
    }
}
