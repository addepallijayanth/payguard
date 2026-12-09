package com.payguard.copilot.client;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import com.payguard.copilot.config.CopilotProperties;

import io.micrometer.observation.ObservationRegistry;

/**
 * Read-only client for the PayGuard services, always called with an explicit bearer token (the analyst's own token,
 * or the service account's for MCP). The downstream services enforce permissions; the copilot gets nothing extra.
 */
@Component
public class PlatformApi {

    private static final ParameterizedTypeReference<Map<String, Object>> MAP = new ParameterizedTypeReference<>() {
    };
    private static final ParameterizedTypeReference<List<Map<String, Object>>> LIST =
            new ParameterizedTypeReference<>() {
            };

    private final RestClient cases;
    private final RestClient payments;
    private final RestClient accounts;
    private final RestClient fraud;

    public PlatformApi(CopilotProperties properties, ObjectProvider<ObservationRegistry> observations) {
        CopilotProperties.Clients clients = properties.clients();
        this.cases = client(clients.caseServiceUrl(), observations);
        this.payments = client(clients.paymentServiceUrl(), observations);
        this.accounts = client(clients.accountServiceUrl(), observations);
        this.fraud = client(clients.fraudServiceUrl(), observations);
    }

    public Map<String, Object> caseById(String caseId, String token) {
        return get(cases, "/api/cases/{id}", token, caseId);
    }

    public Map<String, Object> openCases(int limit, String token) {
        return get(cases, "/api/cases?status=OPEN&size=" + Math.clamp(limit, 1, 50), token);
    }

    public Map<String, Object> caseStats(String token) {
        return get(cases, "/api/cases/stats", token);
    }

    public Map<String, Object> payment(String paymentId, String token) {
        return get(payments, "/api/payments/{id}", token, paymentId);
    }

    public Map<String, Object> recentPayments(String accountId, int limit, String token) {
        return get(payments, "/api/payments?accountId={id}&size=" + Math.clamp(limit, 1, 50), token, accountId);
    }

    public Map<String, Object> paymentStats(String token) {
        return get(payments, "/api/payments/stats?minutes=60", token);
    }

    public Map<String, Object> account(String accountId, String token) {
        return get(accounts, "/api/accounts/{id}", token, accountId);
    }

    public Map<String, Object> linkedAccounts(String accountId, String token) {
        return get(fraud, "/api/fraud/network/{id}", token, accountId);
    }

    public Map<String, Object> fraudModel(String token) {
        return get(fraud, "/api/fraud/model", token);
    }

    public List<Map<String, Object>> merchants(String token) {
        List<Map<String, Object>> body = accounts.get().uri("/api/accounts/merchants")
                .headers(h -> h.setBearerAuth(token))
                .retrieve()
                .body(LIST);
        return body == null ? List.of() : body;
    }

    private static Map<String, Object> get(RestClient client, String uri, String token, Object... vars) {
        try {
            Map<String, Object> body = client.get().uri(uri, vars)
                    .headers(h -> h.setBearerAuth(token))
                    .retrieve()
                    .body(MAP);
            return body == null ? Map.of() : body;
        } catch (RestClientResponseException e) {
            return Map.of("error", e.getStatusCode().value(), "message", "Lookup failed: " + e.getStatusText());
        }
    }

    private static RestClient client(String baseUrl, ObjectProvider<ObservationRegistry> observations) {
        HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(5));
        RestClient.Builder builder = RestClient.builder().baseUrl(baseUrl).requestFactory(factory);
        observations.ifAvailable(builder::observationRegistry);
        return builder.build();
    }
}
