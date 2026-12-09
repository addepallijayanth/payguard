package com.payguard.platform.id;

import java.security.SecureRandom;
import java.util.UUID;

/**
 * RFC 9562 UUID version 7: 48-bit Unix epoch milliseconds followed by random bits.
 * Time-ordered ids keep B-tree indexes compact (inserts append to the right) while staying globally unique,
 * which matters for high-insert tables such as payments, ledger journals and the outbox.
 */
public final class UuidV7 {

    private static final SecureRandom RANDOM = new SecureRandom();

    private UuidV7() {
    }

    public static UUID generate() {
        return fromMillis(System.currentTimeMillis());
    }

    static UUID fromMillis(long epochMillis) {
        long randA = RANDOM.nextInt(1 << 12);                       // 12 random bits
        long mostSigBits = (epochMillis << 16) | (0x7L << 12) | randA;  // version 7
        long randB = RANDOM.nextLong();
        long leastSigBits = (randB & 0x3FFF_FFFF_FFFF_FFFFL) | 0x8000_0000_0000_0000L; // IETF variant
        return new UUID(mostSigBits, leastSigBits);
    }

    /** Extracts the creation time (epoch millis) from a version 7 UUID. */
    public static long timestampOf(UUID uuid) {
        if (uuid.version() != 7) {
            throw new IllegalArgumentException("Not a version 7 UUID: " + uuid);
        }
        return uuid.getMostSignificantBits() >>> 16;
    }
}
