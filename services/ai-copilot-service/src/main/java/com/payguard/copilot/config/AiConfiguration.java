package com.payguard.copilot.config;

import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.chat.client.advisor.MessageChatMemoryAdvisor;
import org.springframework.ai.chat.memory.ChatMemory;
import org.springframework.ai.chat.memory.InMemoryChatMemoryRepository;
import org.springframework.ai.chat.memory.MessageWindowChatMemory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Two chat clients built from the auto-configured (prototype) builder:
 * <ul>
 *   <li>{@code conversationalClient}: remembers the last 20 messages per conversation (analyst chat);</li>
 *   <li>{@code statelessClient}: one-shot tasks (case summary, SAR draft) with no memory.</li>
 * </ul>
 * The model provider is chosen by configuration ({@code spring.ai.model.chat}), not code.
 */
@Configuration(proxyBeanMethods = false)
public class AiConfiguration {

    @Bean
    ChatMemory chatMemory() {
        return MessageWindowChatMemory.builder()
                .chatMemoryRepository(new InMemoryChatMemoryRepository())
                .maxMessages(20)
                .build();
    }

    @Bean
    @Qualifier("conversationalClient")
    ChatClient conversationalClient(ChatClient.Builder builder, ChatMemory chatMemory) {
        return builder.defaultAdvisors(MessageChatMemoryAdvisor.builder(chatMemory).build()).build();
    }

    @Bean
    @Qualifier("statelessClient")
    ChatClient statelessClient(ChatClient.Builder builder) {
        return builder.build();
    }
}
