package com.payguard.notify;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;

import com.payguard.notify.config.StompAuthInterceptor;

class StompAuthInterceptorTest {

    private final StompAuthInterceptor interceptor =
            new StompAuthInterceptor(mock(JwtDecoder.class), new JwtAuthenticationConverter());
    private final MessageChannel channel = mock(MessageChannel.class);

    private static Authentication user(String role) {
        return UsernamePasswordAuthenticationToken.authenticated("someone", null,
                List.of(new SimpleGrantedAuthority("ROLE_" + role)));
    }

    private static Message<byte[]> frame(StompCommand command, String destination, Authentication user) {
        StompHeaderAccessor accessor = StompHeaderAccessor.create(command);
        accessor.setDestination(destination);
        accessor.setUser(user);
        accessor.setLeaveMutable(true);
        return MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());
    }

    @Test
    void analystsMaySubscribeToTheGlobalFeed() {
        assertThatCode(() -> interceptor.preSend(frame(StompCommand.SUBSCRIBE, "/topic/payments", user("ANALYST")),
                channel)).doesNotThrowAnyException();
    }

    @Test
    void customersMayNotSeeOtherPeoplesPayments() {
        assertThatThrownBy(() -> interceptor.preSend(
                frame(StompCommand.SUBSCRIBE, "/topic/payments", user("CUSTOMER")), channel))
                .isInstanceOf(AccessDeniedException.class);
    }

    @Test
    void customersMaySubscribeToTheirOwnQueue() {
        assertThatCode(() -> interceptor.preSend(
                frame(StompCommand.SUBSCRIBE, "/user/queue/payments", user("CUSTOMER")), channel))
                .doesNotThrowAnyException();
    }

    @Test
    void connectWithoutATokenIsRejected() {
        assertThatThrownBy(() -> interceptor.preSend(frame(StompCommand.CONNECT, null, null), channel))
                .isInstanceOf(AccessDeniedException.class)
                .hasMessageContaining("Missing bearer token");
    }

    @Test
    void clientsCannotSend() {
        assertThatThrownBy(() -> interceptor.preSend(frame(StompCommand.SEND, "/app/x", user("ADMIN")), channel))
                .isInstanceOf(AccessDeniedException.class);
    }
}
