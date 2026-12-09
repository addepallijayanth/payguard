package com.payguard.platform.http;

import java.io.IOException;

import org.springframework.http.HttpRequest;
import org.springframework.http.client.ClientHttpRequestExecution;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.ClientHttpResponse;

import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.web.CorrelationIdFilter;

/**
 * Propagates the caller's bearer token and correlation id on service-to-service REST calls (token relay), so the
 * downstream service enforces the same user's permissions (zero-trust: every hop re-validates the JWT).
 */
public class TokenRelayInterceptor implements ClientHttpRequestInterceptor {

    @Override
    public ClientHttpResponse intercept(HttpRequest request, byte[] body, ClientHttpRequestExecution execution)
            throws IOException {
        if (!request.getHeaders().containsHeader("Authorization")) {
            CurrentUser.bearerToken().ifPresent(token -> request.getHeaders().setBearerAuth(token));
        }
        String correlationId = CorrelationIdFilter.current();
        if (correlationId != null) {
            request.getHeaders().set(CorrelationIdFilter.HEADER, correlationId);
        }
        return execution.execute(request, body);
    }
}
