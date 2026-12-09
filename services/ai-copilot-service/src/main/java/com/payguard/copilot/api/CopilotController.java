package com.payguard.copilot.api;

import java.util.List;
import java.util.Map;

import jakarta.validation.Valid;

import org.springframework.http.MediaType;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.copilot.ai.CaseSummaryService;
import com.payguard.copilot.ai.CopilotChatService;
import com.payguard.copilot.ai.CopilotStatusService;
import com.payguard.copilot.ai.SarDraftService;
import com.payguard.copilot.api.dto.CopilotDtos;
import com.payguard.copilot.knowledge.KnowledgeBase;
import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.security.Roles;
import com.payguard.platform.web.ApiException;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import reactor.core.publisher.Flux;

@RestController
@RequestMapping("/api/copilot")
@PreAuthorize(Roles.IS_STAFF)
@Tag(name = "AI Copilot", description = "Generative-AI assistant for fraud analysts (advisory only)")
public class CopilotController {

    private final CaseSummaryService summaries;
    private final SarDraftService sar;
    private final CopilotChatService chat;
    private final CopilotStatusService status;
    private final KnowledgeBase knowledge;

    public CopilotController(CaseSummaryService summaries, SarDraftService sar, CopilotChatService chat,
                             CopilotStatusService status, KnowledgeBase knowledge) {
        this.summaries = summaries;
        this.sar = sar;
        this.chat = chat;
        this.status = status;
        this.knowledge = knowledge;
    }

    @GetMapping("/status")
    @Operation(summary = "Model availability, provider and knowledge-base size")
    public CopilotDtos.Status status() {
        return status.status();
    }

    @PostMapping("/cases/{caseId}/summary")
    @Operation(summary = "Structured AI assessment of a case (cached; refresh=true regenerates)")
    public CopilotDtos.CaseSummary summary(@PathVariable String caseId,
                                           @RequestParam(defaultValue = "false") boolean refresh) {
        return summaries.summarize(requireUuid(caseId), refresh, token(), CurrentUser.username());
    }

    @PostMapping("/cases/{caseId}/sar")
    @Operation(summary = "Draft a Suspicious Activity Report narrative (for analyst review)")
    public CopilotDtos.SarDraft sarDraft(@PathVariable String caseId) {
        return sar.draft(requireUuid(caseId), token(), CurrentUser.username());
    }

    @PostMapping(path = "/chat", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @Operation(summary = "Streaming chat (Server-Sent Events: meta, delta*, done | error)")
    public Flux<ServerSentEvent<Map<String, Object>>> chat(@Valid @RequestBody CopilotDtos.ChatRequest request) {
        return chat.chat(request, token(), CurrentUser.username());
    }

    @PostMapping("/knowledge/search")
    @Operation(summary = "Semantic search over the fraud playbooks (debug view of the RAG retrieval)")
    public List<KnowledgeBase.Hit> search(@Valid @RequestBody CopilotDtos.KnowledgeQuery query) {
        return knowledge.search(query.query(), query.topK() == null ? 4 : query.topK());
    }

    private static String token() {
        return CurrentUser.bearerToken().orElseThrow(() -> ApiException.forbidden("A user token is required"));
    }

    private static String requireUuid(String value) {
        try {
            return java.util.UUID.fromString(value).toString();
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("INVALID_CASE_ID", "Case id must be a UUID");
        }
    }
}
