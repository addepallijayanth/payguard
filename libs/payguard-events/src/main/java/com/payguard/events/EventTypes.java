package com.payguard.events;

/** Values of the envelope {@code eventType} field and the Kafka {@code eventType} header. */
public final class EventTypes {

    public static final String RESERVE_FUNDS = "ReserveFunds";
    public static final String RELEASE_FUNDS = "ReleaseFunds";
    public static final String SETTLE_FUNDS = "SettleFunds";

    public static final String FUNDS_RESERVED = "FundsReserved";
    public static final String FUNDS_REJECTED = "FundsRejected";
    public static final String FUNDS_RELEASED = "FundsReleased";
    public static final String FUNDS_SETTLED = "FundsSettled";
    public static final String FUNDS_SETTLEMENT_FAILED = "FundsSettlementFailed";

    public static final String SCORE_RISK = "ScoreRisk";
    public static final String RISK_SCORED = "RiskScored";

    public static final String OPEN_CASE = "OpenCase";
    public static final String CASE_OPENED = "CaseOpened";
    public static final String CASE_RESOLVED = "CaseResolved";

    public static final String PAYMENT_STATUS_CHANGED = "PaymentStatusChanged";

    /** Kafka header that duplicates the envelope event type (lets consumers route without parsing). */
    public static final String HEADER_EVENT_TYPE = "eventType";
    /** Kafka header carrying the envelope event id. */
    public static final String HEADER_EVENT_ID = "eventId";

    private EventTypes() {
    }
}
