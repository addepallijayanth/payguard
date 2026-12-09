package com.payguard.gateway.config;

import java.net.InetSocketAddress;
import java.security.Principal;
import java.time.Duration;
import java.util.Optional;

import org.springframework.cloud.circuitbreaker.resilience4j.ReactiveResilience4JCircuitBreakerFactory;
import org.springframework.cloud.circuitbreaker.resilience4j.Resilience4JConfigBuilder;
import org.springframework.cloud.client.circuitbreaker.Customizer;
import org.springframework.cloud.gateway.filter.ratelimit.KeyResolver;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.timelimiter.TimeLimiterConfig;
import reactor.core.publisher.Mono;

/** Rate-limit key and circuit-breaker defaults for the routes. */
@Configuration(proxyBeanMethods = false)
public class GatewayResilienceConfig {

    /**
     * Rate limit per authenticated user (JWT principal); anonymous traffic is limited per client IP.
     * Referenced from the routes as {@code #{@principalOrIpKeyResolver}}.
     */
    @Bean
    KeyResolver principalOrIpKeyResolver() {
        return exchange -> exchange.getPrincipal()
                .map(Principal::getName)
                .switchIfEmpty(Mono.fromSupplier(() -> Optional.ofNullable(exchange.getRequest().getRemoteAddress())
                        .map(InetSocketAddress::getAddress)
                        .map(address -> "ip:" + address.getHostAddress())
                        .orElse("ip:unknown")));
    }

    /**
     * Each downstream service has its own breaker (route filter arg {@code name}). Half the last 20 calls failing,
     * or 80 % slower than 3 s, opens it for 15 s; requests then get an instant 503 from {@code /fallback}.
     */
    @Bean
    Customizer<ReactiveResilience4JCircuitBreakerFactory> defaultCircuitBreaker() {
        return factory -> factory.configureDefault(id -> new Resilience4JConfigBuilder(id)
                .circuitBreakerConfig(CircuitBreakerConfig.custom()
                        .slidingWindowSize(20)
                        .minimumNumberOfCalls(10)
                        .failureRateThreshold(50)
                        .slowCallDurationThreshold(Duration.ofSeconds(3))
                        .slowCallRateThreshold(80)
                        .waitDurationInOpenState(Duration.ofSeconds(15))
                        .build())
                .timeLimiterConfig(TimeLimiterConfig.custom().timeoutDuration(Duration.ofSeconds(10)).build())
                .build());
    }

    /**
     * LLM calls are slow by nature (seconds to a minute on a laptop) and stream tokens: allow up to 3 minutes and do
     * not treat slowness as failure. The breaker still turns "copilot not running" into a fast 503, which the UI
     * shows as "AI assistant offline".
     */
    @Bean
    Customizer<ReactiveResilience4JCircuitBreakerFactory> copilotCircuitBreaker() {
        return factory -> factory.configure(builder -> builder
                .circuitBreakerConfig(CircuitBreakerConfig.custom()
                        .slidingWindowSize(10)
                        .minimumNumberOfCalls(5)
                        .failureRateThreshold(50)
                        .slowCallDurationThreshold(Duration.ofMinutes(3))
                        .waitDurationInOpenState(Duration.ofSeconds(10))
                        .build())
                .timeLimiterConfig(TimeLimiterConfig.custom().timeoutDuration(Duration.ofMinutes(3)).build()),
                "ai-copilot-service");
    }
}
