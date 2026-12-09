package com.payguard.notify;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Notification service: fans Kafka events out to browsers over STOMP/WebSocket. Every instance consumes every
 * event (unique consumer group per instance), so clients receive updates whichever instance they connect to.
 */
@SpringBootApplication(scanBasePackages = {
        "com.payguard.notify",
        "com.payguard.platform.web",
        "com.payguard.platform.security",
        "com.payguard.platform.kafka"
})
public class NotificationServiceApplication {

    public static void main(String[] args) {
        SpringApplication.run(NotificationServiceApplication.class, args);
    }
}
