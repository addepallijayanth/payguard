package com.payguard.copilot.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Copilot settings.
 *
 * @param provider            "ollama" (default, local and free) or "openai" (any OpenAI-compatible endpoint)
 * @param chatModel           model name shown in responses and audit records
 * @param embeddingModel      embedding model used for the playbook vector store
 * @param ollamaBaseUrl       used for the availability check
 * @param mcpApiKey           API key required on the MCP endpoint
 * @param serviceClientId     Keycloak confidential client used when an MCP client calls a tool
 * @param serviceClientSecret secret of that client (from the environment)
 * @param tokenUri            Keycloak token endpoint (internal URL)
 * @param retrievalTopK       playbook chunks retrieved per question
 * @param similarityThreshold minimum similarity for a retrieved chunk
 * @param clients             internal URLs of the services the tools read from
 */
@ConfigurationProperties(prefix = "payguard.copilot")
public record CopilotProperties(
        @DefaultValue("ollama") String provider,
        @DefaultValue("llama3.2:3b") String chatModel,
        @DefaultValue("nomic-embed-text") String embeddingModel,
        @DefaultValue("http://localhost:11434") String ollamaBaseUrl,
        String mcpApiKey,
        @DefaultValue("payguard-copilot") String serviceClientId,
        String serviceClientSecret,
        String tokenUri,
        @DefaultValue("4") int retrievalTopK,
        @DefaultValue("0.45") double similarityThreshold,
        @DefaultValue Clients clients) {

    public record Clients(
            @DefaultValue("http://localhost:8083") String caseServiceUrl,
            @DefaultValue("http://localhost:8081") String paymentServiceUrl,
            @DefaultValue("http://localhost:8082") String accountServiceUrl,
            @DefaultValue("http://localhost:8000") String fraudServiceUrl) {
    }
}
