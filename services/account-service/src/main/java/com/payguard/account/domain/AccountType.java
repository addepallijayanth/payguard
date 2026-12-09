package com.payguard.account.domain;

public enum AccountType {
    CUSTOMER,
    MERCHANT,
    /** Bank-side funding account; may go negative (it mirrors deposits made into customer accounts). */
    SYSTEM
}
