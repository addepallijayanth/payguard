package com.payguard.notify.messaging;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

import com.payguard.events.EventEnvelope;
import com.payguard.events.EventTypes;
import com.payguard.events.Topics;
import com.payguard.platform.kafka.EventMapper;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;

/**
 * Kafka → WebSocket bridge. Uses a unique consumer group per instance and starts from the latest offset: this is a
 * live feed (broadcast), not a work queue. Broadcasting is best effort; failures are logged, never retried.
 */
@Component
public class EventBroadcaster {

    static final String PAYMENTS_TOPIC = "/topic/payments";
    static final String CASES_TOPIC = "/topic/cases";
    static final String USER_PAYMENTS_QUEUE = "/queue/payments";

    private static final Logger log = LoggerFactory.getLogger(EventBroadcaster.class);

    private final SimpMessagingTemplate messaging;
    private final EventMapper events;
    private final AtomicInteger sessions = new AtomicInteger();

    public EventBroadcaster(SimpMessagingTemplate messaging, EventMapper events, MeterRegistry meters) {
        this.messaging = messaging;
        this.events = events;
        Gauge.builder("payguard.ws.sessions", sessions, AtomicInteger::get)
                .description("Open WebSocket sessions").register(meters);
    }

    @KafkaListener(
            topics = {Topics.PAYMENT_EVENTS, Topics.CASE_EVENTS},
            groupId = "#{'notification-service-' + T(java.util.UUID).randomUUID().toString()}",
            properties = {"auto.offset.reset=latest"})
    public void onEvent(ConsumerRecord<String, String> record) {
        try {
            EventEnvelope envelope = events.readEnvelope(record.value());
            Map<String, Object> frame = new LinkedHashMap<>();
            frame.put("type", envelope.eventType());
            frame.put("eventId", envelope.eventId());
            frame.put("occurredAt", envelope.occurredAt() == null ? Instant.now().toString()
                    : envelope.occurredAt().toString());
            frame.put("data", envelope.payload());
            // Typed as Object on purpose: Spring Framework 7 added convertAndSend(Object payload, Map headers),
            // so passing a Map here would be ambiguous with convertAndSend(String destination, Object payload).
            Object message = frame;

            switch (envelope.eventType()) {
                case EventTypes.PAYMENT_STATUS_CHANGED -> {
                    messaging.convertAndSend(PAYMENTS_TOPIC, message);
                    if (envelope.payload() instanceof Map<?, ?> payload && payload.get("customerId") != null) {
                        messaging.convertAndSendToUser(payload.get("customerId").toString(), USER_PAYMENTS_QUEUE,
                                message);
                    }
                }
                case EventTypes.CASE_OPENED, EventTypes.CASE_RESOLVED -> messaging.convertAndSend(CASES_TOPIC, message);
                default -> log.trace("Not broadcasting {}", envelope.eventType());
            }
        } catch (RuntimeException e) {
            log.warn("Could not broadcast record {}-{}@{}: {}", record.topic(), record.partition(), record.offset(),
                    e.getMessage());
        }
    }

    @EventListener
    public void onConnected(SessionConnectedEvent event) {
        sessions.incrementAndGet();
    }

    @EventListener
    public void onDisconnected(SessionDisconnectEvent event) {
        sessions.updateAndGet(n -> Math.max(0, n - 1));
    }
}
