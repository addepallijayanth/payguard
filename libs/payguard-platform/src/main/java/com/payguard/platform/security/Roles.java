package com.payguard.platform.security;

/** Keycloak realm roles and ready-made {@code @PreAuthorize} expressions. */
public final class Roles {

    public static final String CUSTOMER = "CUSTOMER";
    public static final String ANALYST = "ANALYST";
    public static final String ADMIN = "ADMIN";

    public static final String IS_CUSTOMER = "hasRole('CUSTOMER')";
    public static final String IS_STAFF = "hasAnyRole('ANALYST','ADMIN')";
    public static final String IS_ADMIN = "hasRole('ADMIN')";
    public static final String IS_AUTHENTICATED = "isAuthenticated()";

    private Roles() {
    }
}
