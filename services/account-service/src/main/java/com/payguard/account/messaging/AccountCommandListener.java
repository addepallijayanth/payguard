package com.payguard.account.messaging;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import com.payguard.events.EventEnvelope;
import com.payguard.events.Topics;
import com.payguard.platform.kafka.EventMapper;

/**
 * Consumes saga commands for this service. Records are keyed by the payer account, so all commands for one account
 * arrive in order on one partition and are processed one at a time.
 */
@Component
public class AccountCommandListener {

    private final AccountCommandHandler handler;
    private final EventMapper events;

    public AccountCommandListener(AccountCommandHandler handler, EventMapper events) {
        this.handler = handler;
        this.events = events;
    }

    @KafkaListener(topics = Topics.ACCOUNT_COMMANDS, groupId = AccountCommandHandler.CONSUMER_GROUP)
    public void onCommand(ConsumerRecord<String, String> record) {
        EventEnvelope envelope = events.readEnvelope(record.value());
        handler.handle(envelope);
    }
}
