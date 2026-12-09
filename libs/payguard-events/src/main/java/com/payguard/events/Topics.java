package com.payguard.events;

/**
 * Kafka topic names. Every topic has a dead-letter twin with the {@link #DLT_SUFFIX} suffix.
 * Command topics are keyed by the payer account id (serialises work per account);
 * event topics are keyed by the payment id (orders all events of one payment).
 */
public final class Topics {

    public static final String ACCOUNT_COMMANDS = "payguard.account.commands";
    public static final String ACCOUNT_EVENTS = "payguard.account.events";
    public static final String RISK_COMMANDS = "payguard.risk.commands";
    public static final String RISK_EVENTS = "payguard.risk.events";
    public static final String CASE_COMMANDS = "payguard.case.commands";
    public static final String CASE_EVENTS = "payguard.case.events";
    public static final String PAYMENT_EVENTS = "payguard.payment.events";

    public static final String DLT_SUFFIX = ".DLT";

    private Topics() {
    }

    public static String dlt(String topic) {
        return topic + DLT_SUFFIX;
    }

    public static boolean isDlt(String topic) {
        return topic != null && topic.endsWith(DLT_SUFFIX);
    }

    public static String originalOf(String dltTopic) {
        if (!isDlt(dltTopic)) {
            throw new IllegalArgumentException("Not a dead-letter topic: " + dltTopic);
        }
        return dltTopic.substring(0, dltTopic.length() - DLT_SUFFIX.length());
    }
}
