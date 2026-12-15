package com.payguard.cases.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import com.payguard.events.OpenCase;

class FraudCaseTest {

    private static FraudCase newCase(CasePriority priority) {
        return FraudCase.open(UUID.randomUUID(), UUID.randomUUID(), "ananya-i", UUID.randomUUID(), UUID.randomUUID(),
                4_500_000L, "INR", 0.71, "[]", "[]", "xgb-test", "RISK_REVIEW", priority);
    }

    @ParameterizedTest
    @CsvSource({"0.95, CRITICAL", "0.9, CRITICAL", "0.8, HIGH", "0.75, HIGH", "0.6, MEDIUM", "0.31, LOW"})
    void priorityFollowsTheRiskScore(double score, CasePriority expected) {
        assertThat(CasePriority.of(score, OpenCase.OpenReason.RISK_REVIEW)).isEqualTo(expected);
    }

    @Test
    void fraudServiceOutageIsMediumPriority() {
        assertThat(CasePriority.of(null, OpenCase.OpenReason.FRAUD_SERVICE_UNAVAILABLE)).isEqualTo(CasePriority.MEDIUM);
    }

    @Test
    void slaDependsOnPriority() {
        FraudCase critical = newCase(CasePriority.CRITICAL);
        assertThat(critical.getSlaDueAt()).isEqualTo(critical.getCreatedAt().plus(CasePriority.CRITICAL.sla()));
    }

    @Test
    void aCaseCanOnlyBeDecidedOnce() {
        FraudCase fraudCase = newCase(CasePriority.HIGH);
        fraudCase.resolve(false, "deepika-p", "Card testing pattern", true);

        assertThat(fraudCase.getStatus()).isEqualTo(CaseStatus.RESOLVED);
        assertThat(fraudCase.getResolution()).isEqualTo("DECLINED");
        assertThat(fraudCase.getConfirmedFraud()).isTrue();
        assertThatThrownBy(() -> fraudCase.resolve(true, "jayanth-a", "override", false))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("already resolved by deepika-p");
    }

    @Test
    void anApprovalCannotBeConfirmedFraud() {
        FraudCase fraudCase = newCase(CasePriority.LOW);
        assertThatThrownBy(() -> fraudCase.resolve(true, "deepika-p", "ok", true))
                .isInstanceOf(IllegalStateException.class);
        assertThat(fraudCase.getStatus()).isEqualTo(CaseStatus.OPEN);
    }
}
