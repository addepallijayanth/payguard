package com.payguard.copilot.ai;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.model.ToolContext;
import org.springframework.ai.tool.annotation.Tool;
import org.springframework.ai.tool.annotation.ToolParam;
import org.springframework.stereotype.Component;

import com.payguard.copilot.client.PlatformApi;
import com.payguard.copilot.guard.PiiRedactor;
import com.payguard.copilot.knowledge.KnowledgeBase;

import tools.jackson.databind.json.JsonMapper;

/**
 * Tools the language model may call (function calling), also exposed to external AI assistants through the MCP
 * server. Strictly READ-ONLY by design (least privilege): there is no tool that approves, declines, freezes or
 * moves anything. Outputs are compact JSON with personal data redacted.
 */
@Component
public class PayGuardTools {

    private static final Logger log = LoggerFactory.getLogger(PayGuardTools.class);

    private final PlatformApi api;
    private final KnowledgeBase knowledge;
    private final TokenResolver tokens;
    private final PiiRedactor redactor;
    private final JsonMapper mapper;

    public PayGuardTools(PlatformApi api, KnowledgeBase knowledge, TokenResolver tokens, PiiRedactor redactor,
                         JsonMapper mapper) {
        this.api = api;
        this.knowledge = knowledge;
        this.tokens = tokens;
        this.redactor = redactor;
        this.mapper = mapper;
    }

    @Tool(description = "Get a fraud review case by its id: payment, amount, risk score, model reasons, rules, "
            + "priority, status and decision.")
    public String getCase(@ToolParam(description = "Case id (UUID)") String caseId, ToolContext context) {
        return run("getCase", () -> api.caseById(caseId, tokens.resolve(context)));
    }

    @Tool(description = "List open fraud review cases, most urgent first.")
    public String listOpenCases(@ToolParam(description = "Maximum number of cases, 1-20", required = false)
                                Integer limit, ToolContext context) {
        return run("listOpenCases", () -> api.openCases(limit == null ? 10 : Math.clamp(limit, 1, 20),
                tokens.resolve(context)));
    }

    @Tool(description = "Get a payment by id, including its status timeline, risk score and decision reasons.")
    public String getPayment(@ToolParam(description = "Payment id (UUID)") String paymentId, ToolContext context) {
        return run("getPayment", () -> api.payment(paymentId, tokens.resolve(context)));
    }

    @Tool(description = "Recent payments sent from or received by an account (newest first). Useful to compare a "
            + "suspicious payment with the customer's normal behaviour.")
    public String getRecentPayments(@ToolParam(description = "Account id (UUID)") String accountId,
                                    @ToolParam(description = "Maximum number of payments, 1-25", required = false)
                                    Integer limit, ToolContext context) {
        return run("getRecentPayments", () -> api.recentPayments(accountId, limit == null ? 10 : Math.clamp(limit, 1, 25),
                tokens.resolve(context)));
    }

    @Tool(description = "Account summary: owner, type, currency, available and held balance, status.")
    public String getAccountSummary(@ToolParam(description = "Account id (UUID)") String accountId,
                                    ToolContext context) {
        return run("getAccountSummary", () -> api.account(accountId, tokens.resolve(context)));
    }

    @Tool(description = "Accounts linked to this account through shared devices or IP addresses (possible money "
            + "mule ring).")
    public String getLinkedAccounts(@ToolParam(description = "Account id (UUID)") String accountId,
                                    ToolContext context) {
        return run("getLinkedAccounts", () -> api.linkedAccounts(accountId, tokens.resolve(context)));
    }

    @Tool(description = "Information about the fraud model in production: version, features, thresholds and "
            + "evaluation metrics.")
    public String getFraudModelInfo(ToolContext context) {
        return run("getFraudModelInfo", () -> api.fraudModel(tokens.resolve(context)));
    }

    @Tool(description = "Live platform KPIs for the last hour: payment volume, approval/decline/review rates and "
            + "the analyst queue.")
    public String getPlatformStats(ToolContext context) {
        return run("getPlatformStats", () -> {
            String token = tokens.resolve(context);
            Map<String, Object> stats = new LinkedHashMap<>();
            stats.put("payments", api.paymentStats(token));
            stats.put("cases", api.caseStats(token));
            return stats;
        });
    }

    @Tool(description = "Search the fraud playbooks and analyst procedures (card testing, account takeover, mule "
            + "networks, structuring, scams, SAR writing). Returns the most relevant passages with their source.")
    public String searchPlaybooks(@ToolParam(description = "What to look up, in plain English") String query) {
        return run("searchPlaybooks", () -> Map.of("results", knowledge.search(query, 4)));
    }

    private String run(String tool, Supplier<Object> call) {
        try {
            Object result = call.get();
            String json = mapper.writeValueAsString(stripMinorUnits(result));
            return redactor.redact(json).text();
        } catch (RuntimeException e) {
            log.warn("Tool {} failed: {}", tool, e.getMessage());
            return "{\"error\":\"" + tool + " is unavailable right now\"}";
        }
    }

    /** Large integer amounts add nothing for the model (formatted amounts are present) and look like phone numbers. */
    @SuppressWarnings("unchecked")
    private static Object stripMinorUnits(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            map.forEach((k, v) -> {
                String key = String.valueOf(k);
                if (!key.endsWith("Minor")) {
                    copy.put(key, stripMinorUnits(v));
                }
            });
            return copy;
        }
        if (value instanceof List<?> list) {
            return list.stream().map(PayGuardTools::stripMinorUnits).toList();
        }
        return value;
    }
}
