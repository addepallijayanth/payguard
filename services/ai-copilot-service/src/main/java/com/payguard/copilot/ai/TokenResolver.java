package com.payguard.copilot.ai;

import java.util.Map;

import org.springframework.ai.chat.model.ToolContext;
import org.springframework.stereotype.Component;

import com.payguard.copilot.client.ServiceTokenProvider;

/**
 * Chooses the identity for a tool call: the analyst's token when the call comes from the copilot chat (passed in the
 * tool context, because streaming may run tools on another thread), otherwise the copilot's service account (MCP).
 */
@Component
public class TokenResolver {

    public static final String ACCESS_TOKEN = "accessToken";

    private final ServiceTokenProvider serviceTokens;

    public TokenResolver(ServiceTokenProvider serviceTokens) {
        this.serviceTokens = serviceTokens;
    }

    public String resolve(ToolContext context) {
        if (context != null) {
            Map<String, Object> values = context.getContext();
            if (values != null && values.get(ACCESS_TOKEN) instanceof String token && !token.isBlank()) {
                return token;
            }
        }
        return serviceTokens.token();
    }
}
