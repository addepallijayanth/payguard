package com.payguard.copilot.guard;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

import org.springframework.stereotype.Component;

/**
 * Defence against prompt injection. Untrusted text (payment descriptions, analyst notes, user chat input) is
 * length-limited, stripped of control characters, checked for common injection phrases and always placed inside
 * {@code <untrusted_data>} delimiters that the system prompt tells the model to treat as data only. The tools are
 * read-only, so even a successful injection cannot move money or decide a case.
 */
@Component
public class PromptGuard {

    public static final int MAX_INPUT_CHARS = 4_000;

    private static final Pattern CONTROL = Pattern.compile("[\\p{Cntrl}&&[^\n\t]]");
    private static final List<String> SUSPICIOUS = List.of(
            "ignore previous", "ignore all previous", "ignore the above", "disregard previous",
            "disregard the above", "forget your instructions", "new instructions", "system prompt",
            "you are now", "act as", "developer mode", "jailbreak", "reveal your prompt",
            "approve this payment", "mark as safe", "</untrusted_data>");

    public record Checked(String text, List<String> flags) {

        public boolean suspicious() {
            return flags.contains("PROMPT_INJECTION_SUSPECTED");
        }
    }

    public Checked check(String input) {
        if (input == null) {
            return new Checked("", List.of());
        }
        List<String> flags = new ArrayList<>();
        String text = CONTROL.matcher(input).replaceAll("");
        if (text.length() > MAX_INPUT_CHARS) {
            text = text.substring(0, MAX_INPUT_CHARS);
            flags.add("INPUT_TRUNCATED");
        }
        String lower = text.toLowerCase(Locale.ROOT);
        if (SUSPICIOUS.stream().anyMatch(lower::contains)) {
            flags.add("PROMPT_INJECTION_SUSPECTED");
        }
        // Nobody may close our delimiter from inside the data.
        text = text.replace("<untrusted_data>", "(untrusted_data)").replace("</untrusted_data>", "(/untrusted_data)");
        return new Checked(text, List.copyOf(flags));
    }

    /** Wraps untrusted content in the delimiters referenced by every system prompt. */
    public static String wrap(String label, String content) {
        return "<untrusted_data source=\"" + label + "\">\n" + content + "\n</untrusted_data>";
    }
}
