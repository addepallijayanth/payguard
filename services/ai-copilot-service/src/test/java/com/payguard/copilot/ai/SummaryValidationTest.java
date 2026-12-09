package com.payguard.copilot.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.payguard.copilot.api.dto.CopilotDtos.LlmCaseSummary;
import com.payguard.copilot.knowledge.KnowledgeBase;

class SummaryValidationTest {

    @Test
    void rejectsUnknownActions() {
        LlmCaseSummary raw = new LlmCaseSummary("s", List.of(), "AUTO_APPROVE", 0.9, "r", List.of());
        assertThat(CaseSummaryService.validate(raw)).isNull();
    }

    @Test
    void normalisesAndClampsAValidAnswer() {
        LlmCaseSummary raw = new LlmCaseSummary("Card testing burst", List.of("a", "", "b", "c", "d", "e", "f"),
                " decline ", 1.7, "Matches the card testing playbook", null);
        LlmCaseSummary valid = CaseSummaryService.validate(raw);
        assertThat(valid).isNotNull();
        assertThat(valid.recommendedAction()).isEqualTo("DECLINE");
        assertThat(valid.confidence()).isEqualTo(1.0);
        assertThat(valid.keyRiskFactors()).hasSize(5).doesNotContain("");
        assertThat(valid.citedPlaybooks()).isEmpty();
    }

    @Test
    void fallbackEscalatesWhenFraudScoringWasUnavailable() {
        CaseContext context = new CaseContext("c1",
                Map.of("openReason", "FRAUD_SERVICE_UNAVAILABLE", "amount", "9999.00", "currency", "INR"),
                Map.of(), Map.of(), Map.of(), Map.of(), List.of(), List.of());
        LlmCaseSummary summary = new FallbackSummarizer().summarize(context);
        assertThat(summary.recommendedAction()).isEqualTo("ESCALATE");
        assertThat(summary.summary()).contains("fail-safe");
    }

    @Test
    void fallbackDeclinesVeryHighScores() {
        CaseContext context = new CaseContext("c2",
                Map.of("riskScore", 0.93, "amount", "45000.00", "currency", "INR", "openReason", "RISK_REVIEW",
                        "reasons", List.of(Map.of("description", "6 payments in the last minute")),
                        "rulesTriggered", List.of("VELOCITY_BURST")),
                Map.of(), Map.of(), Map.of(), Map.of("linkedAccountCount", 5),
                List.of(new KnowledgeBase.Hit("card-testing.md", "Card testing playbook", "...", 0.8)), List.of());
        LlmCaseSummary summary = new FallbackSummarizer().summarize(context);
        assertThat(summary.recommendedAction()).isEqualTo("DECLINE");
        assertThat(summary.keyRiskFactors()).anyMatch(f -> f.contains("6 payments"));
        assertThat(summary.citedPlaybooks()).containsExactly("Card testing playbook");
    }
}
