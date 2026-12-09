package com.payguard.account.api.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record DepositRequest(
        @NotBlank @Pattern(regexp = "\\d{1,12}(\\.\\d{1,2})?", message = "must be a decimal amount like 1000.00")
        String amount,
        @Size(max = 120) String reference) {
}
