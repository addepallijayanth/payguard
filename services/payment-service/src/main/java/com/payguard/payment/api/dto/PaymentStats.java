package com.payguard.payment.api.dto;

import java.util.Map;

public record PaymentStats(
        int windowMinutes,
        long total,
        long pending,
        long inReview,
        long completed,
        long declined,
        long failed,
        double approvalRate,
        double declineRate,
        double reviewRate,
        Double avgRiskScore,
        double tpsLastMinute,
        Map<String, Volume> volumeByCurrency) {

    public record Volume(long amountMinor, String amount) {
    }
}
