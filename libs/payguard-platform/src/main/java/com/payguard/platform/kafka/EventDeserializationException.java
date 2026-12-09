package com.payguard.platform.kafka;

/**
 * A Kafka record could not be parsed into an envelope or payload. Retrying cannot fix it, so the error handler
 * sends the record straight to the dead-letter topic.
 */
public class EventDeserializationException extends RuntimeException {

    public EventDeserializationException(String message, Throwable cause) {
        super(message, cause);
    }
}
