package com.payguard.copilot.ai;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.payguard.platform.id.UuidV7;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;

/**
 * AI audit trail and metrics (model-risk management): who asked what kind of question, which model answered, how
 * long it took, whether guardrails fired and whether the answer came from the model or the fallback. Only a hash of
 * the input is stored, never the raw prompt.
 */
@Component
public class InteractionLog {

    private static final Logger log = LoggerFactory.getLogger(InteractionLog.class);

    private final JdbcClient jdbc;
    private final MeterRegistry meters;

    public InteractionLog(JdbcClient jdbc, MeterRegistry meters) {
        this.jdbc = jdbc;
        this.meters = meters;
    }

    public record Interaction(String type, String actor, UUID caseId, String conversationId, String provider,
                              String model, String outcome, long latencyMs, String input, List<String> flags) {
    }

    public void record(Interaction interaction) {
        meters.counter("payguard.ai.requests", "type", interaction.type(), "outcome", interaction.outcome())
                .increment();
        Timer.builder("payguard.ai.latency")
                .tag("type", interaction.type())
                .publishPercentileHistogram()
                .register(meters)
                .record(java.time.Duration.ofMillis(interaction.latencyMs()));
        try {
            jdbc.sql("""
                            INSERT INTO ai_interaction (id, interaction_type, actor, case_id, conversation_id, provider,
                                                        model, outcome, latency_ms, input_sha256, guardrail_flags)
                            VALUES (:id, :type, :actor, :caseId, :conversationId, :provider, :model, :outcome,
                                    :latency, :inputHash, :flags)
                            """)
                    .param("id", UuidV7.generate())
                    .param("type", interaction.type())
                    .param("actor", interaction.actor())
                    .param("caseId", interaction.caseId())
                    .param("conversationId", interaction.conversationId())
                    .param("provider", interaction.provider())
                    .param("model", interaction.model())
                    .param("outcome", interaction.outcome())
                    .param("latency", interaction.latencyMs())
                    .param("inputHash", sha256(interaction.input()))
                    .param("flags", String.join(",", interaction.flags()))
                    .update();
        } catch (RuntimeException e) {
            log.warn("Could not store AI interaction record: {}", e.getMessage());
        }
    }

    private static String sha256(String input) {
        if (input == null) {
            return null;
        }
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
