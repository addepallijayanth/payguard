package com.payguard.copilot.ai;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

import com.payguard.copilot.api.dto.CopilotDtos.SarDraft;
import com.payguard.copilot.config.CopilotProperties;

/** Drafts a Suspicious Activity Report narrative for the analyst to review, edit and file (never auto-filed). */
@Service
public class SarDraftService {

    static final String DISCLAIMER = "AI-generated draft. It must be reviewed, corrected and approved by a qualified "
            + "analyst before any regulatory filing.";

    private static final Logger log = LoggerFactory.getLogger(SarDraftService.class);

    private final ChatClient chat;
    private final CaseContextBuilder contextBuilder;
    private final InteractionLog interactions;
    private final CopilotProperties properties;

    public SarDraftService(@Qualifier("statelessClient") ChatClient chat, CaseContextBuilder contextBuilder,
                           InteractionLog interactions, CopilotProperties properties) {
        this.chat = chat;
        this.contextBuilder = contextBuilder;
        this.interactions = interactions;
        this.properties = properties;
    }

    public SarDraft draft(String caseId, String token, String actor) {
        long start = System.nanoTime();
        CaseContext context = contextBuilder.build(caseId, token);
        List<String> flags = new ArrayList<>(context.guardrailFlags());
        String evidence = contextBuilder.render(context, flags);

        String narrative;
        String generatedBy = "llm";
        try {
            narrative = chat.prompt()
                    .system(s -> s.text(Prompts.SAR_DRAFT))
                    .user("Draft the SAR narrative for case " + caseId + ".\n\n" + evidence)
                    .call()
                    .content();
            if (narrative == null || narrative.isBlank()) {
                throw new IllegalStateException("empty answer");
            }
        } catch (RuntimeException e) {
            log.warn("LLM SAR draft failed for {}: {}", caseId, e.getMessage());
            narrative = template(context);
            generatedBy = "fallback";
        }
        long latencyMs = (System.nanoTime() - start) / 1_000_000;
        interactions.record(new InteractionLog.Interaction("SAR_DRAFT", actor, UUID.fromString(caseId), null,
                properties.provider(), properties.chatModel(), generatedBy.equals("llm") ? "success" : "fallback",
                latencyMs, evidence, flags));
        return new SarDraft(caseId, narrative, generatedBy, properties.chatModel(), Instant.now(), DISCLAIMER);
    }

    private static String template(CaseContext context) {
        var c = context.fraudCase();
        return """
                DRAFT - requires analyst review before filing.

                ## Summary
                Payment %s of %s %s from account %s to account %s was flagged (risk score %s, open reason %s).

                ## Red flags
                %s

                ## Detection
                Detected automatically by the PayGuard real-time fraud engine (rules + machine-learning model %s).

                ## Analyst actions
                _To be completed by the analyst._

                ## Recommendation
                _To be confirmed by the analyst._
                """.formatted(c.get("paymentId"), c.get("amount"), c.get("currency"), c.get("fromAccountId"),
                c.get("toAccountId"), c.get("riskScore"), c.get("openReason"), redFlags(c.get("reasons")),
                c.get("modelVersion"));
    }

    private static String redFlags(Object reasons) {
        if (!(reasons instanceof List<?> list) || list.isEmpty()) {
            return "- No model reasons available.";
        }
        StringBuilder out = new StringBuilder();
        for (Object reason : list) {
            if (reason instanceof java.util.Map<?, ?> r) {
                out.append("- ").append(r.get("description")).append('\n');
            }
        }
        return out.toString().strip();
    }
}
