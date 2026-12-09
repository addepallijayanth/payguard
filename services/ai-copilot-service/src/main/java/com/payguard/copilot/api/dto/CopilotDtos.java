package com.payguard.copilot.api.dto;

import java.time.Instant;
import java.util.List;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Request/response shapes of the copilot API (see docs/contracts.md section 6.5). */
public final class CopilotDtos {

    private CopilotDtos() {
    }

    public record CaseSummary(
            String caseId,
            String summary,
            List<String> keyRiskFactors,
            String recommendedAction,
            double confidence,
            String rationale,
            List<String> citedPlaybooks,
            String generatedBy,
            String model,
            long latencyMs,
            Instant generatedAt,
            List<String> guardrailFlags) {
    }

    /** What the model is asked to return (structured output). */
    public record LlmCaseSummary(
            String summary,
            List<String> keyRiskFactors,
            String recommendedAction,
            Double confidence,
            String rationale,
            List<String> citedPlaybooks) {
    }

    public record SarDraft(String caseId, String narrative, String generatedBy, String model, Instant generatedAt,
                           String disclaimer) {
    }

    public record ChatRequest(@Size(max = 64) String conversationId,
                              @NotBlank @Size(max = 4000) String message,
                              @Size(max = 64) String caseId) {
    }

    public record KnowledgeQuery(@NotBlank @Size(max = 500) String query, Integer topK) {
    }

    public record Status(boolean available, String provider, String chatModel, String embeddingModel,
                         long knowledgeChunks, boolean knowledgeReady) {
    }
}
