package com.payguard.gateway.config;

import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * @param jwkSetUri      internal Keycloak JWKS URL
 * @param issuer         public issuer that appears in tokens
 * @param audience       required token audience
 * @param allowedOrigins CORS origins allowed to call the API from a browser
 */
@ConfigurationProperties(prefix = "payguard.security")
public record GatewaySecurityProperties(
        String jwkSetUri,
        String issuer,
        @DefaultValue("payguard-api") String audience,
        @DefaultValue({"http://localhost:3000", "http://localhost:5173"}) List<String> allowedOrigins) {
}
