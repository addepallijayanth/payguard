package com.payguard.platform.security;

import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * JWT validation settings. The issuer is the public Keycloak URL that appears in tokens, while the JWKS URL is the
 * internal address the service can reach (they differ inside Docker/Kubernetes), so issuer discovery is not used.
 *
 * @param jwkSetUri    internal JWKS endpoint, e.g. http://keycloak:8080/realms/payguard/protocol/openid-connect/certs
 * @param issuer       expected {@code iss} claim, e.g. http://localhost:8180/realms/payguard
 * @param audience     required entry in the {@code aud} claim
 * @param defaultChain whether to register the default stateless API security filter chain
 * @param publicPaths  extra paths that do not require authentication
 */
@ConfigurationProperties(prefix = "payguard.security")
public record SecurityProperties(
        String jwkSetUri,
        String issuer,
        @DefaultValue("payguard-api") String audience,
        @DefaultValue("true") boolean defaultChain,
        @DefaultValue List<String> publicPaths) {
}
