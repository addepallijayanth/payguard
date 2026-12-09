package com.payguard.copilot.ai;

import java.util.List;
import java.util.Map;

import com.payguard.copilot.knowledge.KnowledgeBase;

/**
 * Everything the model needs to reason about one case, collected deterministically before the prompt is built
 * (rather than hoping a small model calls the right tools).
 */
public record CaseContext(
        String caseId,
        Map<String, Object> fraudCase,
        Map<String, Object> payment,
        Map<String, Object> payerAccount,
        Map<String, Object> recentPayments,
        Map<String, Object> linkedAccounts,
        List<KnowledgeBase.Hit> playbooks,
        List<String> guardrailFlags) {
}
