package com.payguard.account.service;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.time.YearMonth;
import java.util.HexFormat;
import java.util.List;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.account.api.dto.CardResponse;
import com.payguard.account.api.dto.TokenizeCardRequest;
import com.payguard.account.domain.Account;
import com.payguard.account.domain.CardToken;
import com.payguard.account.repository.AccountRepository;
import com.payguard.account.repository.CardTokenRepository;
import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.web.ApiException;

/**
 * Card tokenisation (vault). Validates the PAN (Luhn), derives the brand, stores only a random token, the last
 * four digits and an HMAC-SHA256 fingerprint keyed with a server secret. The PAN itself is never persisted or
 * logged, which keeps the rest of the platform out of PCI-DSS scope.
 */
@Service
public class CardTokenService {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final char[] BASE62 =
            "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".toCharArray();

    private final CardTokenRepository cards;
    private final AccountRepository accounts;
    private final SecretKeySpec fingerprintKey;

    public CardTokenService(CardTokenRepository cards, AccountRepository accounts,
                            @Value("${payguard.cards.fingerprint-key}") String fingerprintKey) {
        this.cards = cards;
        this.accounts = accounts;
        this.fingerprintKey = new SecretKeySpec(fingerprintKey.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
    }

    @Transactional
    public CardResponse tokenize(TokenizeCardRequest request) {
        String username = CurrentUser.username();
        Account account = accounts.findById(request.accountId())
                .filter(a -> a.isOwnedBy(username))
                .orElseThrow(() -> ApiException.notFound("Account not found"));

        String pan = request.pan().replaceAll("[\\s-]", "");
        if (!pan.matches("\\d{12,19}") || !luhnValid(pan)) {
            throw ApiException.badRequest("INVALID_CARD_NUMBER", "The card number is not valid");
        }
        if (YearMonth.of(request.expiryYear(), request.expiryMonth()).isBefore(YearMonth.now())) {
            throw ApiException.badRequest("CARD_EXPIRED", "The card has expired");
        }

        String fingerprint = fingerprint(pan);
        return cards.findByAccountIdAndFingerprint(account.getId(), fingerprint)
                .map(CardResponse::from)
                .orElseGet(() -> CardResponse.from(cards.save(new CardToken(newToken(), account.getId(), username,
                        brandOf(pan), pan.substring(pan.length() - 4), request.expiryMonth(), request.expiryYear(),
                        fingerprint))));
    }

    @Transactional(readOnly = true)
    public List<CardResponse> myCards() {
        return cards.findByOwnerIdOrderByCreatedAtDesc(CurrentUser.username()).stream()
                .map(CardResponse::from)
                .toList();
    }

    /** Luhn (mod 10) checksum used by every card scheme. */
    static boolean luhnValid(String digits) {
        int sum = 0;
        boolean doubleIt = false;
        for (int i = digits.length() - 1; i >= 0; i--) {
            int d = digits.charAt(i) - '0';
            if (doubleIt) {
                d *= 2;
                if (d > 9) {
                    d -= 9;
                }
            }
            sum += d;
            doubleIt = !doubleIt;
        }
        return sum % 10 == 0;
    }

    /** Brand from the issuer identification number (simplified BIN ranges). */
    static String brandOf(String pan) {
        int two = Integer.parseInt(pan.substring(0, 2));
        int three = Integer.parseInt(pan.substring(0, 3));
        int four = Integer.parseInt(pan.substring(0, 4));
        if (pan.startsWith("4")) {
            return "VISA";
        }
        if (two == 34 || two == 37) {
            return "AMEX";
        }
        if ((two >= 51 && two <= 55) || (four >= 2221 && four <= 2720)) {
            return "MASTERCARD";
        }
        if (four == 6011 || (three >= 644 && three <= 649) || two == 65) {
            return "DISCOVER";
        }
        if (two == 60 || two == 81 || two == 82 || three == 508) {
            return "RUPAY";
        }
        return "UNKNOWN";
    }

    private String fingerprint(String pan) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(fingerprintKey);
            return HexFormat.of().formatHex(mac.doFinal(pan.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HMAC-SHA256 unavailable", e);
        }
    }

    private static String newToken() {
        StringBuilder token = new StringBuilder("tok_");
        for (int i = 0; i < 24; i++) {
            token.append(BASE62[RANDOM.nextInt(BASE62.length)]);
        }
        return token.toString();
    }
}
