package com.payguard.events;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import tools.jackson.databind.json.JsonMapper;

/**
 * Consumer-driven contract check: every Java event record must serialise to JSON that satisfies the shared JSON
 * Schema in {@code contracts/events}. The Python fraud-service validates its events against the same files, so the
 * two languages cannot drift apart silently.
 */
class EventContractTest {

    private static final Path SCHEMA_DIR = Path.of("..", "..", "contracts", "events");
    private static final JsonMapper MAPPER = JsonMapper.builder().build();

    private static final UUID PAYMENT = UUID.fromString("0193a1c2-7b4e-7c3d-9f00-000000000001");
    private static final UUID FROM = UUID.fromString("a1000000-0000-4000-8000-000000000001");
    private static final UUID TO = UUID.fromString("b1000000-0000-4000-8000-000000000001");
    private static final UUID OTHER = UUID.fromString("0193a1c2-7b4e-7c3d-9f00-000000000099");
    private static final Instant NOW = Instant.parse("2026-12-09T10:15:30.123Z");

    static Stream<Arguments> samples() {
        var reason = new RiskReason("velocity_1m", "6 payments in the last minute", 0.42);
        return Stream.of(
                Arguments.of("reserve-funds", new ReserveFunds(PAYMENT, FROM, 125_050L, "INR")),
                Arguments.of("release-funds", new ReleaseFunds(PAYMENT, FROM, "FRAUD_DECLINED")),
                Arguments.of("settle-funds", new SettleFunds(PAYMENT, FROM, TO, 125_050L, "INR", "Groceries")),
                Arguments.of("funds-reserved", new FundsReserved(PAYMENT, FROM, OTHER, 125_050L, "INR", 1_000L)),
                Arguments.of("funds-rejected",
                        new FundsRejected(PAYMENT, FROM, FundsRejected.Reason.INSUFFICIENT_FUNDS)),
                Arguments.of("funds-released", new FundsReleased(PAYMENT, FROM, OTHER, 125_050L, "INR")),
                Arguments.of("funds-settled", new FundsSettled(PAYMENT, OTHER, FROM, TO, 125_050L, "INR")),
                Arguments.of("funds-settlement-failed", new FundsSettlementFailed(PAYMENT, "PAYEE_ACCOUNT_CLOSED")),
                Arguments.of("score-risk", new ScoreRisk(PAYMENT, "sanidhya-s", FROM, TO, 125_050L, "INR", "WEB",
                        "5411", "dev-7f3a", "49.36.10.20", "IN", NOW)),
                Arguments.of("risk-scored", new RiskScored(PAYMENT, 0.71, RiskScored.Decision.REVIEW,
                        List.of(reason), List.of("VELOCITY_BURST"), "xgb-2026.12.09-1", 4.2,
                        Map.of("velocity_1m", 6.0))),
                Arguments.of("open-case", new OpenCase(PAYMENT, "sanidhya-s", FROM, TO, 125_050L, "INR", 0.71,
                        List.of(reason), List.of("VELOCITY_BURST"), "xgb-2026.12.09-1",
                        OpenCase.OpenReason.RISK_REVIEW)),
                Arguments.of("case-opened", new CaseOpened(OTHER, PAYMENT, "HIGH", NOW)),
                Arguments.of("case-resolved", new CaseResolved(OTHER, PAYMENT, CaseResolved.Resolution.DECLINED,
                        "deepika-p", "Confirmed card testing", true)),
                Arguments.of("payment-status-changed", new PaymentStatusChanged(PAYMENT, "sanidhya-s", FROM, TO,
                        125_050L, "INR", "PENDING", "FUNDS_RESERVED", null, null, null, "WEB", "5411", "IN",
                        "dev-7f3a", null, NOW, NOW)));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("samples")
    void payloadSatisfiesSchema(String schemaName, Object payload) throws IOException {
        Map<String, Object> schema = readSchema(schemaName);
        Map<String, Object> json = toJsonMap(payload);
        assertConforms(schemaName, schema, json);
    }

    @ParameterizedTest(name = "envelope wrapping {0}")
    @MethodSource("samples")
    void envelopeSatisfiesSchema(String schemaName, Object payload) throws IOException {
        var envelope = new EventEnvelope(OTHER.toString(), typeOf(payload), 1, NOW, "payment-service",
                PAYMENT.toString(), null, PAYMENT.toString(), payload);
        assertConforms("envelope", readSchema("envelope"), toJsonMap(envelope));
    }

    private static String typeOf(Object payload) {
        return payload.getClass().getSimpleName();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> readSchema(String name) throws IOException {
        String raw = Files.readString(SCHEMA_DIR.resolve(name + ".schema.json"));
        return MAPPER.readValue(raw, Map.class);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> toJsonMap(Object value) {
        String json = MAPPER.writeValueAsString(value);
        return MAPPER.readValue(json, Map.class);
    }

    @SuppressWarnings("unchecked")
    private static void assertConforms(String schemaName, Map<String, Object> schema, Map<String, Object> json) {
        List<String> required = (List<String>) schema.getOrDefault("required", List.of());
        Map<String, Object> properties = (Map<String, Object>) schema.get("properties");

        assertThat(json.keySet())
                .as("%s: required properties", schemaName)
                .containsAll(required);

        if (Boolean.FALSE.equals(schema.get("additionalProperties"))) {
            assertThat(properties.keySet())
                    .as("%s: no undeclared properties", schemaName)
                    .containsAll(json.keySet());
        }

        for (var entry : json.entrySet()) {
            Map<String, Object> propertySchema = (Map<String, Object>) properties.get(entry.getKey());
            Object value = entry.getValue();
            if (propertySchema == null || value == null) {
                continue;
            }
            Object enumValues = propertySchema.get("enum");
            if (enumValues instanceof List<?> allowed) {
                assertThat(allowed.contains(value)).as("%s.%s enum value %s", schemaName, entry.getKey(), value)
                        .isTrue();
            }
            Set<String> types = typesOf(propertySchema.get("type"));
            if (types.contains("integer") && !types.contains("number")) {
                assertThat(value).as("%s.%s integer", schemaName, entry.getKey())
                        .isInstanceOfAny(Integer.class, Long.class);
            }
            if ("uuid".equals(propertySchema.get("format"))) {
                assertThat(UUID.fromString(value.toString())).isNotNull();
            }
        }
    }

    private static Set<String> typesOf(Object type) {
        if (type instanceof String single) {
            return Set.of(single);
        }
        if (type instanceof List<?> many) {
            return Set.copyOf(many.stream().map(Object::toString).toList());
        }
        return Set.of();
    }
}
