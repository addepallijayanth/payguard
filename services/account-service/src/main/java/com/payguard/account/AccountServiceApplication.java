package com.payguard.account;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Account service: owns accounts, fund holds, card tokens and the double-entry ledger.
 * Opts into the shared platform packages it needs (web errors, JWT security, Kafka, outbox, OpenAPI).
 */
@SpringBootApplication(scanBasePackages = {
        "com.payguard.account",
        "com.payguard.platform.web",
        "com.payguard.platform.security",
        "com.payguard.platform.kafka",
        "com.payguard.platform.outbox",
        "com.payguard.platform.openapi"
})
public class AccountServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(AccountServiceApplication.class, args);
    }
}
