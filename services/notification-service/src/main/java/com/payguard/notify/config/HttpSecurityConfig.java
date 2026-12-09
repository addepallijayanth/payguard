package com.payguard.notify.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

/**
 * The HTTP handshake on {@code /ws} is open because browsers cannot send an Authorization header on a WebSocket
 * upgrade. Authentication happens on the STOMP CONNECT frame instead ({@link StompAuthInterceptor}); nothing is
 * delivered to a session before its JWT is validated.
 */
@Configuration(proxyBeanMethods = false)
public class HttpSecurityConfig {

    @Bean
    SecurityFilterChain websocketSecurityFilterChain(HttpSecurity http) throws Exception {
        http.csrf(csrf -> csrf.disable())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers("/ws", "/ws/**").permitAll()
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/actuator/info",
                                "/actuator/prometheus").permitAll()
                        .anyRequest().denyAll());
        return http.build();
    }
}
