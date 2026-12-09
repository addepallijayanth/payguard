package com.payguard.payment.api.dto;

import java.util.UUID;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Payment request. {@code amount} is a decimal STRING (never a JSON float) and is converted exactly to minor units.
 * deviceId, ipAddress and country are optional client-supplied device context (a device-fingerprinting SDK in
 * production; the simulator varies them to exercise the fraud rules).
 */
public record CreatePaymentRequest(
        @NotNull UUID fromAccountId,
        @NotNull UUID toAccountId,
        @NotBlank @Pattern(regexp = "\\d{1,12}(\\.\\d{1,2})?", message = "must be a decimal amount like 1250.50")
        String amount,
        @NotBlank @Pattern(regexp = "INR|USD|EUR|GBP", message = "must be one of INR, USD, EUR, GBP")
        String currency,
        @Size(max = 140) String description,
        @Pattern(regexp = "WEB|MOBILE|API|CARD", message = "must be one of WEB, MOBILE, API, CARD") String channel,
        @Size(max = 64) String deviceId,
        @Size(max = 45) @Pattern(regexp = "[0-9A-Fa-f:.]{2,45}", message = "must be an IPv4 or IPv6 address")
        String ipAddress,
        @Pattern(regexp = "[A-Z]{2}", message = "must be an ISO 3166-1 alpha-2 country code") String country) {

    public String channelOrDefault() {
        return channel == null || channel.isBlank() ? "WEB" : channel;
    }
}
