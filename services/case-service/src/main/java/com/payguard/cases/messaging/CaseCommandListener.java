package com.payguard.cases.messaging;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.cases.audit.AuditService;
import com.payguard.cases.domain.CasePriority;
import com.payguard.cases.domain.FraudCase;
import com.payguard.cases.repository.FraudCaseRepository;
import com.payguard.events.CaseOpened;
import com.payguard.events.EventEnvelope;
import com.payguard.events.EventTypes;
import com.payguard.events.OpenCase;
import com.payguard.events.Topics;
import com.payguard.platform.id.UuidV7;
import com.payguard.platform.kafka.EventMapper;
import com.payguard.platform.outbox.OutboxPublisher;
import com.payguard.platform.outbox.ProcessedEventStore;

import io.micrometer.core.instrument.MeterRegistry;

/**
 * Opens a review case for each {@code OpenCase} command. Idempotent twice over: by event id (processed-event
 * marker) and by payment id (one case per payment, unique constraint).
 */
@Component
public class CaseCommandListener {

    static final String CONSUMER_GROUP = "case-service";

    private static final Logger log = LoggerFactory.getLogger(CaseCommandListener.class);

    private final FraudCaseRepository cases;
    private final ProcessedEventStore processedEvents;
    private final OutboxPublisher outbox;
    private final AuditService audit;
    private final EventMapper events;
    private final MeterRegistry meters;

    public CaseCommandListener(FraudCaseRepository cases, ProcessedEventStore processedEvents, OutboxPublisher outbox,
                               AuditService audit, EventMapper events, MeterRegistry meters) {
        this.cases = cases;
        this.processedEvents = processedEvents;
        this.outbox = outbox;
        this.audit = audit;
        this.events = events;
        this.meters = meters;
    }

    @KafkaListener(topics = Topics.CASE_COMMANDS, groupId = CONSUMER_GROUP)
    @Transactional
    public void onCommand(ConsumerRecord<String, String> record) {
        EventEnvelope envelope = events.readEnvelope(record.value());
        if (!EventTypes.OPEN_CASE.equals(envelope.eventType())) {
            log.debug("Ignoring {} on {}", envelope.eventType(), Topics.CASE_COMMANDS);
            return;
        }
        if (!processedEvents.markProcessed(CONSUMER_GROUP, envelope.eventId())) {
            return;
        }
        OpenCase command = events.payload(envelope, OpenCase.class);
        Optional<FraudCase> existing = cases.findByPaymentId(command.paymentId());
        FraudCase fraudCase = existing.orElseGet(() -> open(command));

        String paymentId = command.paymentId().toString();
        outbox.publish(Topics.CASE_EVENTS, paymentId, EventTypes.CASE_OPENED, paymentId, paymentId,
                envelope.eventId(), new CaseOpened(fraudCase.getId(), fraudCase.getPaymentId(),
                        fraudCase.getPriority().name(), fraudCase.getSlaDueAt()));
    }

    private FraudCase open(OpenCase command) {
        CasePriority priority = CasePriority.of(command.riskScore(), command.openReason());
        FraudCase fraudCase = cases.save(FraudCase.open(UuidV7.generate(), command.paymentId(), command.customerId(),
                command.fromAccountId(), command.toAccountId(), command.amountMinor(), command.currency(),
                command.riskScore(), events.toJson(command.reasons()), events.toJson(command.rulesTriggered()),
                command.modelVersion(), command.openReason().name(), priority));

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("paymentId", command.paymentId().toString());
        details.put("openReason", command.openReason().name());
        details.put("priority", priority.name());
        details.put("riskScore", command.riskScore());
        audit.append("system", "CASE_OPENED", "CASE", fraudCase.getId().toString(), details);
        meters.counter("payguard.cases.opened", "priority", priority.name()).increment();
        log.info("Opened {} case {} for payment {}", priority, fraudCase.getId(), command.paymentId());
        return fraudCase;
    }
}
