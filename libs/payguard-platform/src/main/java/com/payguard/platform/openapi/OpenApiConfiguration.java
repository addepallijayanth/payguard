package com.payguard.platform.openapi;

import java.util.List;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import io.swagger.v3.oas.models.security.OAuthFlow;
import io.swagger.v3.oas.models.security.OAuthFlows;
import io.swagger.v3.oas.models.security.Scopes;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import io.swagger.v3.oas.models.servers.Server;

/** OpenAPI 3.1 metadata with two security schemes: Keycloak OAuth2 (PKCE) and a pasted bearer token. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnClass(name = "io.swagger.v3.oas.models.OpenAPI")
@EnableConfigurationProperties(OpenApiProperties.class)
public class OpenApiConfiguration {

    @Bean
    OpenAPI payguardOpenApi(OpenApiProperties properties, @Value("${spring.application.name}") String application) {
        SecurityScheme keycloak = new SecurityScheme()
                .type(SecurityScheme.Type.OAUTH2)
                .description("Keycloak login (Authorization Code + PKCE, client payguard-web)")
                .flows(new OAuthFlows().authorizationCode(new OAuthFlow()
                        .authorizationUrl(properties.authUrl())
                        .tokenUrl(properties.tokenUrl())
                        .scopes(new Scopes().addString("openid", "OpenID Connect"))));
        SecurityScheme bearer = new SecurityScheme()
                .type(SecurityScheme.Type.HTTP)
                .scheme("bearer")
                .bearerFormat("JWT")
                .description("Paste an access token obtained from Keycloak");

        return new OpenAPI()
                .info(new Info()
                        .title("PayGuard " + application)
                        .version("v1")
                        .description("Part of PayGuard, an event-driven payments and real-time fraud platform.")
                        .license(new License().name("MIT")))
                .servers(List.of(new Server().url(properties.serverUrl()).description("API gateway")))
                .components(new Components()
                        .addSecuritySchemes("keycloak", keycloak)
                        .addSecuritySchemes("bearer", bearer))
                .addSecurityItem(new SecurityRequirement().addList("keycloak"))
                .addSecurityItem(new SecurityRequirement().addList("bearer"));
    }
}
