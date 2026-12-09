package com.payguard.payment.config;

import java.util.List;

import org.springframework.stereotype.Component;

import com.payguard.events.RiskReason;

import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/** JSON helpers for the text columns that hold risk reasons, rule ids and stored idempotent responses. */
@Component
public class JsonCodec {

    private static final TypeReference<List<RiskReason>> REASONS = new TypeReference<>() {
    };
    private static final TypeReference<List<String>> STRINGS = new TypeReference<>() {
    };

    private final JsonMapper mapper;

    public JsonCodec(JsonMapper mapper) {
        this.mapper = mapper;
    }

    public String write(Object value) {
        if (value == null) {
            return null;
        }
        try {
            return mapper.writeValueAsString(value);
        } catch (JacksonException e) {
            throw new IllegalStateException("Could not serialise " + value.getClass().getSimpleName(), e);
        }
    }

    public <T> T read(String json, Class<T> type) {
        try {
            return mapper.readValue(json, type);
        } catch (JacksonException e) {
            throw new IllegalStateException("Could not read stored " + type.getSimpleName(), e);
        }
    }

    public List<RiskReason> reasons(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return mapper.readValue(json, REASONS);
        } catch (JacksonException e) {
            return List.of();
        }
    }

    public List<String> strings(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return mapper.readValue(json, STRINGS);
        } catch (JacksonException e) {
            return List.of();
        }
    }
}
