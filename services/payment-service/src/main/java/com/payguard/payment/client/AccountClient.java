package com.payguard.payment.client;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.client.circuitbreaker.CircuitBreaker;
import org.springframework.cloud.client.circuitbreaker.CircuitBreakerFactory;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import com.payguard.payment.config.ResilienceConfiguration;
import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.web.ApiException;
import com.payguard.platform.web.CorrelationIdFilter;

import io.micrometer.observation.ObservationRegistry;

/**
 * Synchronous validation calls to account-service, made with the CALLER's token (token relay): account-service
 * itself decides whether this user may see the source account. Wrapped in a Resilience4j circuit breaker with a
 * time limit; if account-service is unavailable we fail closed (503) rather than accept an unvalidated payment.
 *
 * <p>The breaker may run the call on another thread, so the token and correlation id are captured first.
 */
@Component
public class AccountClient {

    /** What the payment service needs to know about the payer account. */
    public record AccountView(UUID id, String ownerId, String type, String currency, String status) {
    }

    /** Beneficiary view (masked) of the payee account. */
    public record PublicAccountView(UUID id, String displayName, String type, String currency, String status,
                                    String merchantCategory) {
    }

    private final RestClient rest;
    private final CircuitBreaker breaker;

    public AccountClient(@Value("${payguard.clients.account-service-url}") String baseUrl,
                         CircuitBreakerFactory<?, ?> breakers,
                         ObjectProvider<ObservationRegistry> observations) {
        HttpClient httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(3));
        RestClient.Builder builder = RestClient.builder().baseUrl(baseUrl).requestFactory(requestFactory);
        // Observation = HTTP client metrics + W3C traceparent propagation to account-service.
        observations.ifAvailable(builder::observationRegistry);
        this.rest = builder.build();
        this.breaker = breakers.create(ResilienceConfiguration.ACCOUNT_SERVICE);
    }

    /** The payer account if it exists AND the caller may see it (404 from account-service → empty). */
    public Optional<AccountView> ownAccount(UUID accountId) {
        return get("/api/accounts/{id}", accountId, AccountView.class);
    }

    /** The payee account's public view, or empty if it does not exist. */
    public Optional<PublicAccountView> publicAccount(UUID accountId) {
        return get("/api/accounts/{id}/public", accountId, PublicAccountView.class);
    }

    private <T> Optional<T> get(String path, UUID id, Class<T> type) {
        String token = CurrentUser.bearerToken()
                .orElseThrow(() -> ApiException.forbidden("A user token is required"));
        String correlationId = CorrelationIdFilter.current();
        return breaker.run(() -> rest.get()
                        .uri(path, id)
                        .headers(headers -> {
                            headers.setBearerAuth(token);
                            if (correlationId != null) {
                                headers.set(CorrelationIdFilter.HEADER, correlationId);
                            }
                        })
                        .exchange((request, response) -> {
                            int status = response.getStatusCode().value();
                            if (status == 404) {
                                return Optional.<T>empty();
                            }
                            if (response.getStatusCode().is2xxSuccessful()) {
                                return Optional.ofNullable(response.bodyTo(type));
                            }
                            throw new IllegalStateException("account-service answered " + status + " for " + path);
                        }),
                failure -> {
                    throw ApiException.unavailable("ACCOUNT_SERVICE_UNAVAILABLE",
                            "Account validation is temporarily unavailable. Please retry with the same "
                                    + "Idempotency-Key.");
                });
    }
}
