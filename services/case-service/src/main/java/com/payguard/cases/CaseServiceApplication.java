package com.payguard.cases;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Case service: the analyst review queue and the tamper-evident audit trail of every decision. */
@SpringBootApplication(scanBasePackages = {
        "com.payguard.cases",
        "com.payguard.platform.web",
        "com.payguard.platform.security",
        "com.payguard.platform.kafka",
        "com.payguard.platform.outbox",
        "com.payguard.platform.openapi"
})
public class CaseServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(CaseServiceApplication.class, args);
    }
}
