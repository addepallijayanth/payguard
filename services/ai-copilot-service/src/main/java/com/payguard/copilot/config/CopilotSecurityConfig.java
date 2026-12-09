package com.payguard.copilot.config;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.filter.OncePerRequestFilter;

import com.payguard.platform.security.DefaultApiSecurityConfiguration;

/**
 * REST API: Keycloak JWT (analysts/admins). MCP endpoint: an API key header, because MCP clients such as IDE
 * assistants do not run the OAuth flow; the MCP tools themselves call the platform with a least-privilege
 * service account and are read-only. The MCP endpoint is not exposed through the gateway.
 */
@Configuration(proxyBeanMethods = false)
public class CopilotSecurityConfig {

    @Bean
    SecurityFilterChain copilotSecurityFilterChain(HttpSecurity http, JwtDecoder jwtDecoder,
                                                   JwtAuthenticationConverter jwtAuthenticationConverter,
                                                   CopilotProperties properties) throws Exception {
        http.csrf(csrf -> csrf.disable())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .addFilterBefore(new McpApiKeyFilter(properties.mcpApiKey()), UsernamePasswordAuthenticationFilter.class)
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(DefaultApiSecurityConfiguration.ALWAYS_PUBLIC.toArray(String[]::new)).permitAll()
                        .requestMatchers("/mcp", "/mcp/**", "/sse", "/sse/**").permitAll()
                        .anyRequest().authenticated())
                .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt -> jwt
                        .decoder(jwtDecoder)
                        .jwtAuthenticationConverter(jwtAuthenticationConverter)));
        return http.build();
    }

    /** Constant-time API key check for the MCP endpoints. */
    static final class McpApiKeyFilter extends OncePerRequestFilter {

        private final byte[] expected;

        McpApiKeyFilter(String apiKey) {
            this.expected = apiKey == null ? new byte[0] : apiKey.getBytes(StandardCharsets.UTF_8);
        }

        @Override
        protected boolean shouldNotFilter(HttpServletRequest request) {
            String path = request.getRequestURI();
            return !(path.startsWith("/mcp") || path.startsWith("/sse"));
        }

        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            String provided = request.getHeader("X-API-Key");
            boolean valid = expected.length > 0 && provided != null
                    && MessageDigest.isEqual(expected, provided.getBytes(StandardCharsets.UTF_8));
            if (!valid) {
                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
                response.getWriter().write("{\"type\":\"https://payguard.dev/problems/unauthorized\","
                        + "\"title\":\"Unauthorized\",\"status\":401,\"detail\":\"A valid X-API-Key header is required\"}");
                return;
            }
            chain.doFilter(request, response);
        }
    }
}
