package com.payguard.platform.kafka;

import java.time.Instant;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import com.payguard.events.EventEnvelope;
import com.payguard.platform.id.UuidV7;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/** Builds, serialises and parses event envelopes with the application's Jackson 3 mapper. */
@Component
public class EventMapper {

    private final JsonMapper mapper;
    private final String source;

    public EventMapper(JsonMapper mapper, @Value("${spring.application.name}") String source) {
        this.mapper = mapper;
        this.source = source;
    }

    public EventEnvelope newEnvelope(String eventType, String aggregateId, String correlationId, String causationId,
                                     Object payload) {
        return new EventEnvelope(UuidV7.generate().toString(), eventType, 1, Instant.now(), source,
                correlationId, causationId, aggregateId, payload);
    }

    public String toJson(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JacksonException e) {
            throw new IllegalStateException("Could not serialise " + value.getClass().getSimpleName(), e);
        }
    }

    public EventEnvelope readEnvelope(String json) {
        try {
            return mapper.readValue(json, EventEnvelope.class);
        } catch (JacksonException | IllegalArgumentException e) {
            throw new EventDeserializationException("Invalid event envelope", e);
        }
    }

    public <T> T payload(EventEnvelope envelope, Class<T> type) {
        try {
            return mapper.convertValue(envelope.payload(), type);
        } catch (JacksonException | IllegalArgumentException e) {
            throw new EventDeserializationException(
                    "Invalid " + envelope.eventType() + " payload in event " + envelope.eventId(), e);
        }
    }

    public String source() {
        return source;
    }
}
