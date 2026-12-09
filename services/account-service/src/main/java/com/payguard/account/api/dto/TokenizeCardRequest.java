package com.payguard.account.api.dto;

import java.util.UUID;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** Test card numbers only (e.g. 4111 1111 1111 1111). The PAN is validated and discarded, never stored. */
public record TokenizeCardRequest(
        @NotNull UUID accountId,
        @NotBlank @Size(max = 23) String pan,
        @Min(1) @Max(12) int expiryMonth,
        @Min(2024) @Max(2100) int expiryYear) {

    @Override
    public String toString() {
        return "TokenizeCardRequest[accountId=" + accountId + ", pan=****]";
    }
}
