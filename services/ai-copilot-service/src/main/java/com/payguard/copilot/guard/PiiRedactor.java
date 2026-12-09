package com.payguard.copilot.guard;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.stereotype.Component;

/**
 * Data minimisation before anything reaches a language model: card numbers (Luhn-valid 13-19 digits), e-mail
 * addresses, phone numbers and the host part of IPv4 addresses are masked. Account/payment UUIDs are kept, because
 * the analyst needs them and they are pseudonymous identifiers. Important even with a local model, and essential
 * if a hosted model is configured.
 */
@Component
public class PiiRedactor {

    private static final Pattern CARD = Pattern.compile("\\b(?:\\d[ -]?){12,18}\\d\\b");
    private static final Pattern EMAIL = Pattern.compile("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}");
    private static final Pattern PHONE = Pattern.compile("(?<![\\w-])\\+?\\d[\\d ()-]{8,}\\d(?![\\w-])");
    private static final Pattern IPV4 = Pattern.compile("\\b(\\d{1,3}\\.\\d{1,3})\\.\\d{1,3}\\.\\d{1,3}\\b");
    private static final Pattern UUID_PATTERN = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    public record Redaction(String text, List<String> flags) {
    }

    public Redaction redact(String input) {
        if (input == null || input.isEmpty()) {
            return new Redaction(input, List.of());
        }
        // Protect UUIDs first: their digit groups must never be mistaken for card or phone numbers.
        List<String> uuids = new ArrayList<>();
        Matcher uuidMatcher = UUID_PATTERN.matcher(input);
        StringBuilder protectedText = new StringBuilder();
        while (uuidMatcher.find()) {
            uuids.add(uuidMatcher.group());
            uuidMatcher.appendReplacement(protectedText, "⟦" + (uuids.size() - 1) + "⟧");
        }
        uuidMatcher.appendTail(protectedText);

        List<String> flags = new ArrayList<>();
        String text = replaceCards(protectedText.toString(), flags);
        text = replace(EMAIL, text, "[email]", "EMAIL_REDACTED", flags);
        text = replaceIps(text, flags);
        text = replace(PHONE, text, "[phone]", "PHONE_REDACTED", flags);

        for (int i = 0; i < uuids.size(); i++) {
            text = text.replace("⟦" + i + "⟧", uuids.get(i));
        }
        return new Redaction(text, List.copyOf(flags));
    }

    private static String replaceCards(String input, List<String> flags) {
        Matcher matcher = CARD.matcher(input);
        StringBuilder out = new StringBuilder();
        boolean found = false;
        while (matcher.find()) {
            String digits = matcher.group().replaceAll("[ -]", "");
            if (luhn(digits)) {
                found = true;
                matcher.appendReplacement(out, "[card ****" + digits.substring(digits.length() - 4) + "]");
            } else {
                matcher.appendReplacement(out, Matcher.quoteReplacement(matcher.group()));
            }
        }
        matcher.appendTail(out);
        if (found) {
            flags.add("CARD_REDACTED");
        }
        return out.toString();
    }

    private static String replaceIps(String input, List<String> flags) {
        Matcher matcher = IPV4.matcher(input);
        if (!matcher.find()) {
            return input;
        }
        flags.add("IP_MASKED");
        return matcher.replaceAll("$1.x.x");
    }

    private static String replace(Pattern pattern, String input, String replacement, String flag, List<String> flags) {
        Matcher matcher = pattern.matcher(input);
        if (!matcher.find()) {
            return input;
        }
        flags.add(flag);
        return matcher.replaceAll(Matcher.quoteReplacement(replacement));
    }

    static boolean luhn(String digits) {
        int sum = 0;
        boolean doubleIt = false;
        for (int i = digits.length() - 1; i >= 0; i--) {
            int d = digits.charAt(i) - '0';
            if (d < 0 || d > 9) {
                return false;
            }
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
}
