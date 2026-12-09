package com.payguard.copilot.ai;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

import com.payguard.copilot.client.PlatformApi;
import com.payguard.copilot.config.CopilotProperties;
import com.payguard.copilot.guard.PiiRedactor;
import com.payguard.copilot.guard.PromptGuard;
import com.payguard.copilot.knowledge.KnowledgeBase;
import com.payguard.platform.web.ApiException;

import tools.jackson.databind.json.JsonMapper;

/** Gathers case evidence from the services and renders it as delimited, redacted prompt context. */
@Component
public class CaseContextBuilder {

    private final PlatformApi api;
    private final KnowledgeBase knowledge;
    private final PiiRedactor redactor;
    private final PromptGuard guard;
    private final JsonMapper mapper;
    private final CopilotProperties properties;

    public CaseContextBuilder(PlatformApi api, KnowledgeBase knowledge, PiiRedactor redactor, PromptGuard guard,
                              JsonMapper mapper, CopilotProperties properties) {
        this.api = api;
        this.knowledge = knowledge;
        this.redactor = redactor;
        this.guard = guard;
        this.mapper = mapper;
        this.properties = properties;
    }

    public CaseContext build(String caseId, String token) {
        Map<String, Object> fraudCase = api.caseById(caseId, token);
        if (fraudCase.containsKey("error") || fraudCase.isEmpty()) {
            throw ApiException.notFound("Case not found");
        }
        String paymentId = String.valueOf(fraudCase.get("paymentId"));
        String accountId = String.valueOf(fraudCase.get("fromAccountId"));

        Map<String, Object> payment = api.payment(paymentId, token);
        Map<String, Object> account = api.account(accountId, token);
        Map<String, Object> recent = api.recentPayments(accountId, 10, token);
        Map<String, Object> linked = api.linkedAccounts(accountId, token);

        List<KnowledgeBase.Hit> playbooks = knowledge.isReady()
                ? knowledge.search(retrievalQuery(fraudCase), properties.retrievalTopK())
                : List.of();

        List<String> flags = new ArrayList<>();
        Object description = payment.get("description");
        if (description != null && guard.check(description.toString()).suspicious()) {
            flags.add("PROMPT_INJECTION_SUSPECTED");
        }
        return new CaseContext(caseId, fraudCase, payment, account, recent, linked, playbooks, flags);
    }

    /** Renders the evidence for the prompt: every piece is redacted and wrapped as untrusted data. */
    public String render(CaseContext context, List<String> flagsOut) {
        StringBuilder out = new StringBuilder();
        section(out, "fraud_case", context.fraudCase(), flagsOut);
        section(out, "payment", slimPayment(context.payment()), flagsOut);
        section(out, "payer_account", context.payerAccount(), flagsOut);
        section(out, "recent_payments_of_payer", slimPage(context.recentPayments()), flagsOut);
        section(out, "linked_accounts_graph", context.linkedAccounts(), flagsOut);
        if (!context.playbooks().isEmpty()) {
            out.append("Relevant internal playbook passages (trusted reference material):\n");
            for (KnowledgeBase.Hit hit : context.playbooks()) {
                out.append("--- ").append(hit.title()).append(" (").append(hit.source()).append(")\n")
                        .append(hit.excerpt()).append('\n');
            }
        }
        return out.toString();
    }

    private void section(StringBuilder out, String label, Object value, List<String> flagsOut) {
        PromptGuard.Checked checked = guard.check(mapper.writeValueAsString(strip(value)));
        PiiRedactor.Redaction redaction = redactor.redact(checked.text());
        flagsOut.addAll(checked.flags());
        flagsOut.addAll(redaction.flags());
        out.append(PromptGuard.wrap(label, redaction.text())).append("\n\n");
    }

    private static String retrievalQuery(Map<String, Object> fraudCase) {
        StringBuilder query = new StringBuilder("fraud investigation ");
        if (fraudCase.get("rulesTriggered") instanceof List<?> rules) {
            rules.forEach(rule -> query.append(rule).append(' '));
        }
        if (fraudCase.get("reasons") instanceof List<?> reasons) {
            for (Object reason : reasons) {
                if (reason instanceof Map<?, ?> r && r.get("description") != null) {
                    query.append(r.get("description")).append(". ");
                }
            }
        }
        return query.toString();
    }

    private static Map<String, Object> slimPayment(Map<String, Object> payment) {
        Map<String, Object> slim = new LinkedHashMap<>(payment);
        slim.remove("timeline");
        return slim;
    }

    private static Object slimPage(Map<String, Object> page) {
        Object content = page.get("content");
        if (!(content instanceof List<?> items)) {
            return page;
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Object item : items) {
            if (item instanceof Map<?, ?> p) {
                Map<String, Object> row = new LinkedHashMap<>();
                for (String key : List.of("createdAt", "amount", "currency", "status", "toAccountId",
                        "merchantCategory", "channel", "riskScore", "decision")) {
                    row.put(key, p.get(key));
                }
                rows.add(row);
            }
        }
        return rows;
    }

    private static Object strip(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            map.forEach((k, v) -> {
                if (!String.valueOf(k).endsWith("Minor")) {
                    copy.put(String.valueOf(k), strip(v));
                }
            });
            return copy;
        }
        if (value instanceof List<?> list) {
            return list.stream().map(CaseContextBuilder::strip).toList();
        }
        return value;
    }
}
