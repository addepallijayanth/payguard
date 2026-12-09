package com.payguard.cases.api.dto;

import java.util.Map;

public record CaseStats(
        long open,
        long inProgress,
        long resolvedToday,
        long slaBreached,
        Double avgResolutionMinutes,
        Map<String, Long> byPriority) {
}
