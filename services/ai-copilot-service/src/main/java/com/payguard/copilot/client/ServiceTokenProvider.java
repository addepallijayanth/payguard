package com.payguard.copilot.client;

import java.time.Instant;
import java.util.Map;

import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;

import com.payguard.copilot.config.CopilotProperties;

/**
 * OAuth2 client-credentials token for the copilot's own service account (role ANALYST, read-only use). Used only
 * when a tool is called by an MCP client; analyst requests always run with the analyst's own token.
 */
@Component
public class ServiceTokenProvider {

    private final RestClient rest = RestClient.create();
    private final CopilotProperties properties;

    private volatile String cachedToken;
    private volatile Instant expiresAt = Instant.EPOCH;

    public ServiceTokenProvider(CopilotProperties properties) {
        this.properties = properties;
    }

    public synchronized String token() {
        if (cachedToken != null && Instant.now().isBefore(expiresAt)) {
            return cachedToken;
        }
        if (properties.tokenUri() == null || properties.serviceClientSecret() == null) {
            throw new IllegalStateException("The copilot service account is not configured");
        }
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "client_credentials");
        form.add("client_id", properties.serviceClientId());
        form.add("client_secret", properties.serviceClientSecret());
        Map<String, Object> response = rest.post()
                .uri(properties.tokenUri())
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body(form)
                .retrieve()
                .body(new ParameterizedTypeReference<Map<String, Object>>() {
                });
        if (response == null || response.get("access_token") == null) {
            throw new IllegalStateException("Keycloak returned no access token for the copilot service account");
        }
        long expiresIn = response.get("expires_in") instanceof Number n ? n.longValue() : 60L;
        cachedToken = response.get("access_token").toString();
        expiresAt = Instant.now().plusSeconds(Math.max(10, expiresIn - 30));
        return cachedToken;
    }
}
