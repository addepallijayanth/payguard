package com.payguard.payment.api.dto;

import java.time.Instant;

public record DltTopicInfo(String topic, String originalTopic, long messageCount, long pendingReplay) {

    public record Message(int partition, long offset, String key, String eventType, String eventId,
                          Instant timestamp, String exceptionMessage, String value) {
    }

    public record ReplayResult(String topic, int replayed) {
    }
}
