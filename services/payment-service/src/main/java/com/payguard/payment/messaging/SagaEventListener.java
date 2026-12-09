package com.payguard.payment.messaging;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import com.payguard.events.Topics;
import com.payguard.payment.saga.SagaOrchestrator;
import com.payguard.platform.kafka.EventMapper;

/** Replies from the participants of the saga. Keyed by payment id, so each payment's events stay in order. */
@Component
public class SagaEventListener {

    private final SagaOrchestrator orchestrator;
    private final EventMapper events;

    public SagaEventListener(SagaOrchestrator orchestrator, EventMapper events) {
        this.orchestrator = orchestrator;
        this.events = events;
    }

    @KafkaListener(topics = {Topics.ACCOUNT_EVENTS, Topics.RISK_EVENTS, Topics.CASE_EVENTS}, groupId = "payment-service")
    public void onEvent(ConsumerRecord<String, String> record) {
        orchestrator.handle(events.readEnvelope(record.value()));
    }
}
