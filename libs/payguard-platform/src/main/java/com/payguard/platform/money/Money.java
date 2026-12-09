package com.payguard.platform.money;

import java.math.BigDecimal;
import java.util.Currency;
import java.util.Objects;
import java.util.Set;

/**
 * Money as an integer number of minor units (paise, cents) plus an ISO-4217 currency.
 * Floating point is never used for money: amounts arrive as decimal strings and are converted exactly.
 *
 * @param minor    amount in minor units
 * @param currency ISO-4217 code, one of {@link #SUPPORTED}
 */
public record Money(long minor, String currency) {

    public static final Set<String> SUPPORTED = Set.of("INR", "USD", "EUR", "GBP");

    /** Upper bound per payment: 1,000,000,000.00 in major units. */
    public static final long MAX_MINOR = 100_000_000_000L;

    public Money {
        Objects.requireNonNull(currency, "currency");
        requireSupported(currency);
    }

    /**
     * Parses a positive decimal string such as {@code "1250.50"} into minor units.
     *
     * @throws IllegalArgumentException if the amount is malformed, not positive, too large or has more decimal
     *                                  places than the currency allows
     */
    public static Money parse(String amount, String currency) {
        requireSupported(currency);
        if (amount == null || amount.isBlank()) {
            throw new IllegalArgumentException("Amount is required");
        }
        BigDecimal value;
        try {
            value = new BigDecimal(amount.trim());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("Amount must be a decimal number, e.g. 1250.50");
        }
        if (value.signum() <= 0) {
            throw new IllegalArgumentException("Amount must be greater than zero");
        }
        int digits = fractionDigits(currency);
        if (value.stripTrailingZeros().scale() > digits) {
            throw new IllegalArgumentException(currency + " amounts allow at most " + digits + " decimal places");
        }
        long minor;
        try {
            minor = value.movePointRight(digits).longValueExact();
        } catch (ArithmeticException e) {
            throw new IllegalArgumentException("Amount is too large");
        }
        if (minor > MAX_MINOR) {
            throw new IllegalArgumentException("Amount exceeds the per-payment limit");
        }
        return new Money(minor, currency);
    }

    public static int fractionDigits(String currency) {
        return Currency.getInstance(currency).getDefaultFractionDigits();
    }

    /** Formats minor units as a plain decimal string, e.g. {@code 125050, "INR" -> "1250.50"}. */
    public static String format(long minor, String currency) {
        return BigDecimal.valueOf(minor, fractionDigits(currency)).toPlainString();
    }

    public String formatted() {
        return format(minor, currency);
    }

    private static void requireSupported(String currency) {
        if (currency == null || !SUPPORTED.contains(currency)) {
            throw new IllegalArgumentException("Unsupported currency: " + currency + " (supported: " + SUPPORTED + ")");
        }
    }
}
