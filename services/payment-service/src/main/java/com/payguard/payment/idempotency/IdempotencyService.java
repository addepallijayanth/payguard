package com.payguard.payment.idempotency;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.payment.api.dto.CreatePaymentRequest;
import com.payguard.platform.web.ApiException;

/**
 * Idempotency keys (Stripe-style). The key is stored with a SHA-256 hash of the request and the response:
 * <ul>
 *   <li>same key + same request → the stored response is replayed (no second payment);</li>
 *   <li>same key + different request → 422 (the client has a bug);</li>
 *   <li>same key while the first request is still running → 409.</li>
 * </ul>
 * The record is inserted in the same transaction as the payment, so a crash can never leave a key without its
 * payment. A concurrent duplicate blocks on the primary key until the first commits, then replays.
 */
@Service
public class IdempotencyService {

    private static final Logger log = LoggerFactory.getLogger(IdempotencyService.class);
    private static final Pattern KEY_FORMAT = Pattern.compile("[A-Za-z0-9_-]{8,64}");

    private final JdbcClient jdbc;

    public IdempotencyService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public record StoredRequest(String requestHash, String status, Integer responseStatus, String responseBody,
                                UUID resourceId) {

        public boolean completed() {
            return "COMPLETED".equals(status);
        }
    }

    public static void validateKey(String key) {
        if (key == null || !KEY_FORMAT.matcher(key).matches()) {
            throw ApiException.badRequest("INVALID_IDEMPOTENCY_KEY",
                    "Idempotency-Key must be 8-64 characters of letters, digits, '-' or '_'");
        }
    }

    /** Canonical hash of the request: field order fixed, amount normalised ("100" equals "100.00"). */
    public static String hash(CreatePaymentRequest request) {
        String canonical = String.join("|",
                String.valueOf(request.fromAccountId()),
                String.valueOf(request.toAccountId()),
                new BigDecimal(request.amount()).stripTrailingZeros().toPlainString(),
                request.currency(),
                nullToEmpty(request.description()),
                request.channelOrDefault(),
                nullToEmpty(request.deviceId()),
                nullToEmpty(request.ipAddress()),
                nullToEmpty(request.country()));
        try {
            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(sha256.digest(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    public Optional<StoredRequest> find(String customerId, String key) {
        return jdbc.sql("""
                        SELECT request_hash, status, response_status, response_body, resource_id
                        FROM idempotency_record
                        WHERE customer_id = :customer AND idempotency_key = :key AND expires_at > now()
                        """)
                .param("customer", customerId)
                .param("key", key)
                .query((rs, rowNum) -> new StoredRequest(
                        rs.getString("request_hash"),
                        rs.getString("status"),
                        (Integer) rs.getObject("response_status"),
                        rs.getString("response_body"),
                        rs.getObject("resource_id", UUID.class)))
                .optional();
    }

    /** Claims the key inside the caller's transaction. Returns false if another request already holds it. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean tryClaim(String customerId, String key, String requestHash) {
        // Expired records are reclaimable: delete first, then insert.
        jdbc.sql("DELETE FROM idempotency_record WHERE customer_id = :customer AND idempotency_key = :key "
                        + "AND expires_at <= now()")
                .param("customer", customerId)
                .param("key", key)
                .update();
        int inserted = jdbc.sql("""
                        INSERT INTO idempotency_record (customer_id, idempotency_key, request_hash, status)
                        VALUES (:customer, :key, :hash, 'IN_PROGRESS')
                        ON CONFLICT DO NOTHING
                        """)
                .param("customer", customerId)
                .param("key", key)
                .param("hash", requestHash)
                .update();
        return inserted == 1;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void complete(String customerId, String key, int responseStatus, String responseBody, UUID resourceId) {
        jdbc.sql("""
                        UPDATE idempotency_record
                        SET status = 'COMPLETED', response_status = :status, response_body = :body,
                            resource_id = :resourceId
                        WHERE customer_id = :customer AND idempotency_key = :key
                        """)
                .param("status", responseStatus)
                .param("body", responseBody)
                .param("resourceId", resourceId)
                .param("customer", customerId)
                .param("key", key)
                .update();
    }

    @Scheduled(cron = "${payguard.idempotency.cleanup-cron:0 7 * * * *}")
    public void purgeExpired() {
        int removed = jdbc.sql("DELETE FROM idempotency_record WHERE expires_at < now()").update();
        if (removed > 0) {
            log.info("Removed {} expired idempotency records", removed);
        }
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }
}
