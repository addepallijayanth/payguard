package com.payguard.platform.openapi;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * OpenAPI document settings. "Try it out" in Swagger UI calls the gateway, and the Authorize button runs the
 * Keycloak Authorization Code + PKCE flow with the public {@code payguard-web} client.
 *
 * @param serverUrl base URL used by Swagger UI requests (the gateway)
 * @param authUrl   Keycloak authorization endpoint (public URL)
 * @param tokenUrl  Keycloak token endpoint (public URL)
 */
@ConfigurationProperties(prefix = "payguard.openapi")
public record OpenApiProperties(
        @DefaultValue("http://localhost:8080") String serverUrl,
        @DefaultValue("http://localhost:8180/realms/payguard/protocol/openid-connect/auth") String authUrl,
        @DefaultValue("http://localhost:8180/realms/payguard/protocol/openid-connect/token") String tokenUrl) {
}
