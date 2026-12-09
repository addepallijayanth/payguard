package com.payguard.account.domain;

public enum AccountStatus {
    ACTIVE,
    /** No new holds; existing holds can still be released or settled. */
    FROZEN,
    CLOSED
}
