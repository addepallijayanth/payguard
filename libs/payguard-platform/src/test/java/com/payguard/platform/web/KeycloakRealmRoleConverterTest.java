package com.payguard.platform.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;

import com.payguard.platform.security.AudienceValidator;
import com.payguard.platform.security.KeycloakRealmRoleConverter;

class KeycloakRealmRoleConverterTest {

    private static Jwt jwt(Map<String, Object> claims) {
        Jwt.Builder builder = Jwt.withTokenValue("token")
                .header("alg", "RS256")
                .issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(300));
        claims.forEach(builder::claim);
        return builder.build();
    }

    @Test
    void mapsRealmRolesToSpringAuthorities() {
        Jwt token = jwt(Map.of("realm_access", Map.of("roles", List.of("ANALYST", "offline_access"))));
        List<String> authorities = new KeycloakRealmRoleConverter().convert(token).stream()
                .map(GrantedAuthority::getAuthority)
                .toList();
        assertThat(authorities).containsExactlyInAnyOrder("ROLE_ANALYST", "ROLE_offline_access");
    }

    @Test
    void handlesTokensWithoutRoles() {
        assertThat(new KeycloakRealmRoleConverter().convert(jwt(Map.of("sub", "x")))).isEmpty();
    }

    @Test
    void audienceValidatorRequiresPayguardApi() {
        AudienceValidator validator = new AudienceValidator("payguard-api");
        assertThat(validator.validate(jwt(Map.of("aud", List.of("account", "payguard-api")))).hasErrors()).isFalse();
        assertThat(validator.validate(jwt(Map.of("aud", List.of("account")))).hasErrors()).isTrue();
    }
}
