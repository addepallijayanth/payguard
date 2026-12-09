package com.payguard.platform.security;

import java.util.Optional;

import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/** Convenience access to the authenticated caller (the JWT {@code preferred_username} is the user id). */
public final class CurrentUser {

    private CurrentUser() {
    }

    public static Optional<Authentication> authentication() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        return Optional.ofNullable(authentication).filter(Authentication::isAuthenticated);
    }

    public static String username() {
        return authentication()
                .map(Authentication::getName)
                .orElseThrow(() -> new AuthenticationCredentialsNotFoundException("No authenticated user"));
    }

    public static boolean hasRole(String role) {
        String authority = "ROLE_" + role;
        return authentication()
                .map(auth -> auth.getAuthorities().stream().anyMatch(a -> authority.equals(a.getAuthority())))
                .orElse(false);
    }

    /** Analysts and admins can see every customer's data. */
    public static boolean isStaff() {
        return hasRole(Roles.ANALYST) || hasRole(Roles.ADMIN);
    }

    /** The raw bearer token, used to call other services on the user's behalf (token relay). */
    public static Optional<String> bearerToken() {
        return authentication()
                .filter(JwtAuthenticationToken.class::isInstance)
                .map(JwtAuthenticationToken.class::cast)
                .map(token -> token.getToken().getTokenValue());
    }
}
