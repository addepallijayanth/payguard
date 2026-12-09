package com.payguard.platform.id;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.Test;

class UuidV7Test {

    @Test
    void hasVersionSevenAndIetfVariant() {
        UUID uuid = UuidV7.generate();
        assertThat(uuid.version()).isEqualTo(7);
        assertThat(uuid.variant()).isEqualTo(2);
    }

    @Test
    void embedsTheTimestamp() {
        long millis = 1_765_275_330_123L;
        assertThat(UuidV7.timestampOf(UuidV7.fromMillis(millis))).isEqualTo(millis);
    }

    @Test
    void sortsByCreationTime() {
        UUID earlier = UuidV7.fromMillis(1_000L);
        UUID later = UuidV7.fromMillis(2_000L);
        assertThat(earlier.toString()).isLessThan(later.toString());
    }

    @Test
    void isUnique() {
        Set<UUID> ids = new HashSet<>();
        for (int i = 0; i < 100_000; i++) {
            ids.add(UuidV7.generate());
        }
        assertThat(ids).hasSize(100_000);
    }
}
