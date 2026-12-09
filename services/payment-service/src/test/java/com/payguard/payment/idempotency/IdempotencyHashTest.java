package com.payguard.payment.idempotency;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.payguard.payment.api.dto.CreatePaymentRequest;
import com.payguard.platform.web.ApiException;

class IdempotencyHashTest {

    private static final UUID FROM = UUID.fromString("a1000000-0000-4000-8000-000000000001");
    private static final UUID TO = UUID.fromString("b1000000-0000-4000-8000-000000000001");

    private static CreatePaymentRequest request(String amount, String description) {
        return new CreatePaymentRequest(FROM, TO, amount, "INR", description, null, null, null, null);
    }

    @Test
    void equivalentAmountsHashTheSame() {
        assertThat(IdempotencyService.hash(request("100", "x")))
                .isEqualTo(IdempotencyService.hash(request("100.00", "x")));
    }

    @Test
    void differentBodiesHashDifferently() {
        assertThat(IdempotencyService.hash(request("100.00", "rent")))
                .isNotEqualTo(IdempotencyService.hash(request("100.00", "groceries")));
        assertThat(IdempotencyService.hash(request("100.00", "x")))
                .isNotEqualTo(IdempotencyService.hash(request("100.01", "x")));
    }

    @Test
    void defaultChannelIsPartOfTheHash() {
        CreatePaymentRequest implicitWeb = request("10.00", null);
        CreatePaymentRequest explicitWeb = new CreatePaymentRequest(FROM, TO, "10.00", "INR", null, "WEB", null, null,
                null);
        assertThat(IdempotencyService.hash(implicitWeb)).isEqualTo(IdempotencyService.hash(explicitWeb));
    }

    @Test
    void validatesKeyFormat() {
        IdempotencyService.validateKey("3f6c1d2e-8a8b-4c4d-9e9f-0a1b2c3d4e5f");
        assertThatThrownBy(() -> IdempotencyService.validateKey("short")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> IdempotencyService.validateKey("has spaces in it")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> IdempotencyService.validateKey(null)).isInstanceOf(ApiException.class);
    }
}
