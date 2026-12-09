package com.payguard.payment.saga;

import java.util.List;

import org.springframework.stereotype.Component;

import com.payguard.events.EventTypes;
import com.payguard.events.OpenCase;
import com.payguard.events.ReleaseFunds;
import com.payguard.events.ReserveFunds;
import com.payguard.events.RiskReason;
import com.payguard.events.ScoreRisk;
import com.payguard.events.SettleFunds;
import com.payguard.events.Topics;
import com.payguard.payment.config.JsonCodec;
import com.payguard.payment.domain.Payment;
import com.payguard.platform.outbox.OutboxPublisher;

/**
 * Saga commands sent by the orchestrator. Account and risk commands are keyed by the payer account id so that all
 * work for one account is ordered on one partition; case commands are keyed by payment id.
 */
@Component
public class SagaCommands {

    private final OutboxPublisher outbox;
    private final JsonCodec json;

    public SagaCommands(OutboxPublisher outbox, JsonCodec json) {
        this.outbox = outbox;
        this.json = json;
    }

    public void reserveFunds(Payment p, String causationId) {
        send(Topics.ACCOUNT_COMMANDS, p.getFromAccountId().toString(), EventTypes.RESERVE_FUNDS, p, causationId,
                new ReserveFunds(p.getId(), p.getFromAccountId(), p.getAmountMinor(), p.getCurrency()));
    }

    public void releaseFunds(Payment p, String reason, String causationId) {
        send(Topics.ACCOUNT_COMMANDS, p.getFromAccountId().toString(), EventTypes.RELEASE_FUNDS, p, causationId,
                new ReleaseFunds(p.getId(), p.getFromAccountId(), reason));
    }

    public void settleFunds(Payment p, String causationId) {
        send(Topics.ACCOUNT_COMMANDS, p.getFromAccountId().toString(), EventTypes.SETTLE_FUNDS, p, causationId,
                new SettleFunds(p.getId(), p.getFromAccountId(), p.getToAccountId(), p.getAmountMinor(),
                        p.getCurrency(), p.getDescription()));
    }

    public void scoreRisk(Payment p, String causationId) {
        send(Topics.RISK_COMMANDS, p.getFromAccountId().toString(), EventTypes.SCORE_RISK, p, causationId,
                new ScoreRisk(p.getId(), p.getCustomerId(), p.getFromAccountId(), p.getToAccountId(),
                        p.getAmountMinor(), p.getCurrency(), p.getChannel(), p.getMerchantCategory(),
                        p.getDeviceId(), p.getIpAddress(), p.getCountry(), p.getCreatedAt()));
    }

    public void openCase(Payment p, OpenCase.OpenReason openReason, List<RiskReason> fallbackReasons,
                         String causationId) {
        List<RiskReason> reasons = p.getRiskScore() == null ? fallbackReasons : json.reasons(p.getDecisionReasonsJson());
        send(Topics.CASE_COMMANDS, p.getId().toString(), EventTypes.OPEN_CASE, p, causationId,
                new OpenCase(p.getId(), p.getCustomerId(), p.getFromAccountId(), p.getToAccountId(),
                        p.getAmountMinor(), p.getCurrency(), p.getRiskScore(), reasons,
                        json.strings(p.getRulesTriggeredJson()), p.getModelVersion(), openReason));
    }

    private void send(String topic, String key, String eventType, Payment p, String causationId, Object payload) {
        String paymentId = p.getId().toString();
        outbox.publish(topic, key, eventType, paymentId, paymentId, causationId, payload);
    }
}
