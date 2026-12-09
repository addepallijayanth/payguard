package com.payguard.copilot;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * AI copilot for fraud analysts. The AI only advises: it has read-only tools, never changes a payment or a case,
 * and every answer is shown to a human who makes the decision (human-in-the-loop).
 */
@SpringBootApplication(scanBasePackages = {
        "com.payguard.copilot",
        "com.payguard.platform.web",
        "com.payguard.platform.security",
        "com.payguard.platform.openapi"
})
@ConfigurationPropertiesScan("com.payguard.copilot")
@EnableScheduling
public class CopilotApplication {

    public static void main(String[] args) {
        SpringApplication.run(CopilotApplication.class, args);
    }
}
