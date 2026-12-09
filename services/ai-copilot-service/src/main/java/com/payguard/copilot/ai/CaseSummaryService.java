package com.payguard.copilot.ai;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

import com.payguard.copilot.api.dto.CopilotDtos.CaseSummary;
import com.payguard.copilot.api.dto.CopilotDtos.LlmCaseSummary;
import com.payguard.copilot.config.CopilotProperties;

import tools.jackson.databind.json.JsonMapper;

/**
 * Structured case assessment. The model must return JSON matching {@link LlmCaseSummary}; the answer is validated
 * (allowed action values, confidence range, list sizes). Invalid or missing answers fall back to deterministic
 * rules, and every call is audited. Results are cached per case.
 */
@Service
public class CaseSummaryService {

    private static final Logger log = LoggerFactory.getLogger(CaseSummaryService.class);
    private static final Set<String> ACTIONS = Set.of("APPROVE", "DECLINE", "ESCALATE");

    private final ChatClient chat;
    private final CaseContextBuilder contextBuilder;
    private final FallbackSummarizer fallback;
    private final InteractionLog interactions;
    private final JdbcClient jdbc;
    private final JsonMapper mapper;
    private final CopilotProperties properties;

    public CaseSummaryService(@Qualifier("statelessClient") ChatClient chat, CaseContextBuilder contextBuilder,
                              FallbackSummarizer fallback, InteractionLog interactions, JdbcClient jdbc,
                              JsonMapper mapper, CopilotProperties properties) {
        this.chat = chat;
        this.contextBuilder = contextBuilder;
        this.fallback = fallback;
        this.interactions = interactions;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.properties = properties;
    }

    public CaseSummary summarize(String caseId, boolean refresh, String token, String actor) {
        UUID caseUuid = UUID.fromString(caseId);
        if (!refresh) {
            Optional<CaseSummary> cached = cached(caseUuid);
            if (cached.isPresent()) {
                return cached.get();
            }
        }

        long start = System.nanoTime();
        CaseContext context = contextBuilder.build(caseId, token);
        List<String> flags = new ArrayList<>(context.guardrailFlags());
        String evidence = contextBuilder.render(context, flags);

        LlmCaseSummary answer = null;
        String generatedBy = "llm";
        String outcome = "success";
        try {
            answer = chat.prompt()
                    .system(s -> s.text(Prompts.CASE_SUMMARY))
                    .user("Case " + caseId + " evidence:\n\n" + evidence)
                    .call()
                    .entity(LlmCaseSummary.class);
            answer = validate(answer);
        } catch (RuntimeException e) {
            log.warn("LLM case summary failed for {}: {}", caseId, e.getMessage());
            answer = null;
        }
        if (answer == null) {
            answer = fallback.summarize(context);
            generatedBy = "fallback";
            outcome = "fallback";
        }

        long latencyMs = (System.nanoTime() - start) / 1_000_000;
        CaseSummary summary = new CaseSummary(caseId, answer.summary(), answer.keyRiskFactors(),
                answer.recommendedAction(), answer.confidence(), answer.rationale(), answer.citedPlaybooks(),
                generatedBy, properties.chatModel(), latencyMs, Instant.now(), List.copyOf(Set.copyOf(flags)));
        interactions.record(new InteractionLog.Interaction("CASE_SUMMARY", actor, caseUuid, null,
                properties.provider(), properties.chatModel(), outcome, latencyMs, evidence, summary.guardrailFlags()));
        store(caseUuid, summary);
        return summary;
    }

    /** Returns a sanitised answer, or null if it is unusable. */
    static LlmCaseSummary validate(LlmCaseSummary raw) {
        if (raw == null || raw.summary() == null || raw.summary().isBlank() || raw.recommendedAction() == null) {
            return null;
        }
        String action = raw.recommendedAction().trim().toUpperCase(java.util.Locale.ROOT);
        if (!ACTIONS.contains(action)) {
            return null;
        }
        double confidence = raw.confidence() == null ? 0.5 : Math.clamp(raw.confidence(), 0d, 1d);
        List<String> factors = raw.keyRiskFactors() == null ? List.of()
                : raw.keyRiskFactors().stream().filter(f -> f != null && !f.isBlank()).limit(5).toList();
        List<String> cited = raw.citedPlaybooks() == null ? List.of()
                : raw.citedPlaybooks().stream().filter(c -> c != null && !c.isBlank()).limit(5).toList();
        String rationale = raw.rationale() == null ? "" : raw.rationale();
        return new LlmCaseSummary(truncate(raw.summary(), 1_200), factors, action, confidence,
                truncate(rationale, 1_200), cited);
    }

    private Optional<CaseSummary> cached(UUID caseId) {
        return jdbc.sql("SELECT summary_json FROM case_summary WHERE case_id = :caseId")
                .param("caseId", caseId)
                .query(String.class)
                .optional()
                .map(json -> mapper.readValue(json, CaseSummary.class));
    }

    private void store(UUID caseId, CaseSummary summary) {
        jdbc.sql("""
                        INSERT INTO case_summary (case_id, summary_json, model, generated_by, created_at)
                        VALUES (:caseId, :json, :model, :generatedBy, now())
                        ON CONFLICT (case_id) DO UPDATE
                        SET summary_json = EXCLUDED.summary_json, model = EXCLUDED.model,
                            generated_by = EXCLUDED.generated_by, created_at = now()
                        """)
                .param("caseId", caseId)
                .param("json", mapper.writeValueAsString(summary))
                .param("model", summary.model())
                .param("generatedBy", summary.generatedBy())
                .update();
    }

    private static String truncate(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max) + "...";
    }
}
