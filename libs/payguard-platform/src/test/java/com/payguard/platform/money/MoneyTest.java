package com.payguard.platform.money;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class MoneyTest {

    @ParameterizedTest
    @CsvSource({
            "1250.50, INR, 125050",
            "1250.5, INR, 125050",
            "1250, INR, 125000",
            "0.01, USD, 1",
            "1000000000.00, INR, 100000000000"
    })
    void parsesDecimalStringsExactly(String amount, String currency, long expectedMinor) {
        assertThat(Money.parse(amount, currency).minor()).isEqualTo(expectedMinor);
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-5", "0.00", "abc", "", "12.345", "1000000000.01", "1e3x"})
    void rejectsInvalidAmounts(String amount) {
        assertThatThrownBy(() -> Money.parse(amount, "INR")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void rejectsUnsupportedCurrency() {
        assertThatThrownBy(() -> Money.parse("10.00", "BTC"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unsupported currency");
    }

    @Test
    void formatsMinorUnits() {
        assertThat(Money.format(125_050L, "INR")).isEqualTo("1250.50");
        assertThat(Money.format(5L, "USD")).isEqualTo("0.05");
        assertThat(new Money(-25_000_000L, "INR").formatted()).isEqualTo("-250000.00");
    }

    @Test
    void neverUsesFloatingPoint() {
        // 0.1 + 0.2 != 0.3 in binary floating point; minor units keep it exact.
        long sum = Money.parse("0.1", "USD").minor() + Money.parse("0.2", "USD").minor();
        assertThat(sum).isEqualTo(Money.parse("0.3", "USD").minor());
    }
}
