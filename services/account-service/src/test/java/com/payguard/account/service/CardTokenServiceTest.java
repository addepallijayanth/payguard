package com.payguard.account.service;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class CardTokenServiceTest {

    @ParameterizedTest
    @ValueSource(strings = {"4111111111111111", "5555555555554444", "378282246310005", "6011111111111117"})
    void acceptsValidTestCards(String pan) {
        assertThat(CardTokenService.luhnValid(pan)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"4111111111111112", "1234567812345678", "5555555555554440"})
    void rejectsInvalidChecksums(String pan) {
        assertThat(CardTokenService.luhnValid(pan)).isFalse();
    }

    @ParameterizedTest
    @CsvSource({
            "4111111111111111, VISA",
            "5555555555554444, MASTERCARD",
            "2223003122003222, MASTERCARD",
            "378282246310005, AMEX",
            "6011111111111117, DISCOVER",
            "6521000000000000, DISCOVER",
            "6070000000000000, RUPAY",
            "9999999999999995, UNKNOWN"
    })
    void detectsTheBrand(String pan, String brand) {
        assertThat(CardTokenService.brandOf(pan)).isEqualTo(brand);
    }
}
