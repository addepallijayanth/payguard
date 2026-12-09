package com.payguard.payment;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/**
 * Payment service: accepts payments (idempotently) and orchestrates the payment saga across the account, fraud
 * and case services through Kafka, with timeouts and compensation.
 */
@SpringBootApplication(scanBasePackages = {
        "com.payguard.payment",
        "com.payguard.platform.web",
        "com.payguard.platform.security",
        "com.payguard.platform.kafka",
        "com.payguard.platform.outbox",
        "com.payguard.platform.openapi"
})
@ConfigurationPropertiesScan("com.payguard.payment")
public class PaymentServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(PaymentServiceApplication.class, args);
    }
}
