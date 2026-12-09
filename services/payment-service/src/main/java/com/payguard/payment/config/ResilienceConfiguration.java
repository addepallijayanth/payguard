package com.payguard.payment.config;

import java.time.Duration;

import org.springframework.cloud.circuitbreaker.resilience4j.Resilience4JCircuitBreakerFactory;
import org.springframework.cloud.client.circuitbreaker.Customizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.timelimiter.TimeLimiterConfig;

/**
 * Circuit breaker for the synchronous call to account-service (payment validation). When account-service is slow
 * or down the breaker opens after half of the last 20 calls fail, payment creation fails fast with 503 instead of
 * piling up threads, and it probes again after 10 seconds.
 */
@Configuration(proxyBeanMethods = false)
public class ResilienceConfiguration {

    public static final String ACCOUNT_SERVICE = "account-service";

    @Bean
    Customizer<Resilience4JCircuitBreakerFactory> accountServiceCircuitBreaker() {
        return factory -> factory.configure(builder -> builder
                .circuitBreakerConfig(CircuitBreakerConfig.custom()
                        .slidingWindowSize(20)
                        .minimumNumberOfCalls(10)
                        .failureRateThreshold(50)
                        .slowCallDurationThreshold(Duration.ofSeconds(2))
                        .slowCallRateThreshold(80)
                        .waitDurationInOpenState(Duration.ofSeconds(10))
                        .permittedNumberOfCallsInHalfOpenState(3)
                        .build())
                .timeLimiterConfig(TimeLimiterConfig.custom()
                        .timeoutDuration(Duration.ofSeconds(3))
                        .build()), ACCOUNT_SERVICE);
    }
}
