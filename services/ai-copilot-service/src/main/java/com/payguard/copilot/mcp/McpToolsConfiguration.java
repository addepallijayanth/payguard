package com.payguard.copilot.mcp;

import org.springframework.ai.tool.ToolCallbackProvider;
import org.springframework.ai.tool.method.MethodToolCallbackProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.payguard.copilot.ai.PayGuardTools;

/**
 * Model Context Protocol server: the same read-only PayGuard tools the copilot uses are offered to any MCP client
 * (an IDE assistant, a desktop AI app, MCP Inspector) over Streamable HTTP at {@code /mcp}, protected by an API key.
 * One tool implementation, two consumers.
 */
@Configuration(proxyBeanMethods = false)
public class McpToolsConfiguration {

    @Bean
    ToolCallbackProvider payguardMcpTools(PayGuardTools tools) {
        return MethodToolCallbackProvider.builder().toolObjects(tools).build();
    }
}
