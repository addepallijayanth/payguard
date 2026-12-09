package com.payguard.notify.config;

import java.security.Principal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.stereotype.Component;

/**
 * STOMP-level security:
 * <ul>
 *   <li>CONNECT must carry {@code Authorization: Bearer <jwt>}; the token is validated like any REST call.</li>
 *   <li>{@code /topic/**} (all payments, all cases) is for ANALYST/ADMIN only.</li>
 *   <li>{@code /user/queue/**} is the caller's private queue (their own payments).</li>
 *   <li>Clients may not SEND; this is a server-to-client feed.</li>
 * </ul>
 */
@Component
public class StompAuthInterceptor implements ChannelInterceptor {

    private static final Logger log = LoggerFactory.getLogger(StompAuthInterceptor.class);

    private final JwtDecoder jwtDecoder;
    private final JwtAuthenticationConverter converter;

    public StompAuthInterceptor(JwtDecoder jwtDecoder, JwtAuthenticationConverter converter) {
        this.jwtDecoder = jwtDecoder;
        this.converter = converter;
    }

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
        if (accessor == null || accessor.getCommand() == null) {
            return message;
        }
        StompCommand command = accessor.getCommand();
        switch (command) {
            case CONNECT -> accessor.setUser(authenticate(accessor));
            case SUBSCRIBE -> authorizeSubscription(accessor.getUser(), accessor.getDestination());
            case SEND -> throw new AccessDeniedException("Clients cannot send messages on this channel");
            default -> {
                // DISCONNECT, UNSUBSCRIBE, heartbeats: nothing to check
            }
        }
        return message;
    }

    private Authentication authenticate(StompHeaderAccessor accessor) {
        String header = accessor.getFirstNativeHeader("Authorization");
        if (header == null) {
            header = accessor.getFirstNativeHeader("authorization");
        }
        if (header == null || !header.startsWith("Bearer ")) {
            throw new AccessDeniedException("Missing bearer token on STOMP CONNECT");
        }
        try {
            Jwt jwt = jwtDecoder.decode(header.substring("Bearer ".length()).trim());
            AbstractAuthenticationToken authentication = converter.convert(jwt);
            if (authentication == null) {
                throw new AccessDeniedException("Token could not be converted");
            }
            return authentication;
        } catch (JwtException e) {
            log.debug("Rejected STOMP CONNECT: {}", e.getMessage());
            throw new AccessDeniedException("Invalid or expired token");
        }
    }

    private static void authorizeSubscription(Principal user, String destination) {
        if (!(user instanceof Authentication authentication) || !authentication.isAuthenticated()) {
            throw new AccessDeniedException("Not authenticated");
        }
        if (destination == null) {
            throw new AccessDeniedException("Missing destination");
        }
        if (destination.startsWith("/user/queue/")) {
            return;
        }
        if (destination.startsWith("/topic/")) {
            boolean staff = authentication.getAuthorities().stream()
                    .anyMatch(a -> "ROLE_ANALYST".equals(a.getAuthority()) || "ROLE_ADMIN".equals(a.getAuthority()));
            if (staff) {
                return;
            }
        }
        throw new AccessDeniedException("Not allowed to subscribe to " + destination);
    }
}
