package com.payguard.copilot.ai;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import org.springframework.stereotype.Service;

import com.payguard.copilot.api.dto.CopilotDtos.Status;
import com.payguard.copilot.config.CopilotProperties;
import com.payguard.copilot.knowledge.KnowledgeBase;

/** Lets the UI show "AI assistant online/offline" and which model is in use. */
@Service
public class CopilotStatusService {

    private final CopilotProperties properties;
    private final KnowledgeBase knowledge;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();

    public CopilotStatusService(CopilotProperties properties, KnowledgeBase knowledge) {
        this.properties = properties;
        this.knowledge = knowledge;
    }

    public Status status() {
        return new Status(modelReachable(), properties.provider(), properties.chatModel(),
                properties.embeddingModel(), knowledge.chunkCount(), knowledge.isReady());
    }

    private boolean modelReachable() {
        if (!"ollama".equalsIgnoreCase(properties.provider())) {
            return true; // hosted providers: assume reachable; failures surface per request
        }
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(properties.ollamaBaseUrl() + "/api/tags"))
                    .timeout(Duration.ofSeconds(2))
                    .GET()
                    .build();
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            return response.statusCode() == 200 && response.body().contains(properties.chatModel().split(":")[0]);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (Exception e) {
            return false;
        }
    }
}
