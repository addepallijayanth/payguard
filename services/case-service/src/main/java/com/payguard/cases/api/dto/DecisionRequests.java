package com.payguard.cases.api.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Request bodies for case actions. */
public final class DecisionRequests {

    private DecisionRequests() {
    }

    public record Approve(@NotBlank @Size(max = 1000) String note) {
    }

    public record Decline(@NotBlank @Size(max = 1000) String note, boolean confirmedFraud) {
    }

    public record Assign(@Size(max = 64) String assignee) {
    }
}
