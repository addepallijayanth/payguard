package com.payguard.payment.service;

import java.util.List;

import org.springframework.stereotype.Component;

import com.payguard.events.PaymentStatusChanged;
import com.payguard.payment.api.dto.PaymentResponse;
import com.payguard.payment.config.JsonCodec;
import com.payguard.payment.domain.Payment;
import com.payguard.payment.domain.PaymentStatus;
import com.payguard.payment.domain.PaymentStatusChange;
import com.payguard.platform.money.Money;

/** Maps the payment aggregate to API responses and integration events. */
@Component
public class PaymentMapper {

    private final JsonCodec json;

    public PaymentMapper(JsonCodec json) {
        this.json = json;
    }

    public PaymentResponse toResponse(Payment payment, List<PaymentStatusChange> history) {
        List<PaymentResponse.TimelineEntry> timeline = history.stream()
                .map(change -> new PaymentResponse.TimelineEntry(change.getToStatus().name(), change.getReason(),
                        change.getOccurredAt()))
                .toList();
        return new PaymentResponse(
                payment.getId(),
                payment.getCustomerId(),
                payment.getFromAccountId(),
                payment.getToAccountId(),
                payment.getAmountMinor(),
                Money.format(payment.getAmountMinor(), payment.getCurrency()),
                payment.getCurrency(),
                payment.getDescription(),
                payment.getChannel(),
                payment.getMerchantCategory(),
                payment.getStatus().name(),
                payment.getFailureReason(),
                payment.getRiskScore(),
                payment.getDecision(),
                json.reasons(payment.getDecisionReasonsJson()),
                json.strings(payment.getRulesTriggeredJson()),
                payment.getModelVersion(),
                payment.getCaseId(),
                payment.getCreatedAt(),
                payment.getUpdatedAt(),
                timeline);
    }

    public PaymentStatusChanged toStatusChanged(Payment payment, PaymentStatus previous, String reason) {
        return new PaymentStatusChanged(
                payment.getId(),
                payment.getCustomerId(),
                payment.getFromAccountId(),
                payment.getToAccountId(),
                payment.getAmountMinor(),
                payment.getCurrency(),
                previous == null ? null : previous.name(),
                payment.getStatus().name(),
                reason,
                payment.getRiskScore(),
                payment.getDecision(),
                payment.getChannel(),
                payment.getMerchantCategory(),
                payment.getCountry(),
                payment.getDeviceId(),
                payment.getCaseId(),
                payment.getCreatedAt(),
                payment.getUpdatedAt());
    }
}
