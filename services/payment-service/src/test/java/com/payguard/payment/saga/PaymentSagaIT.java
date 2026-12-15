package com.payguard.payment.saga;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.kafka.KafkaContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;

import com.payguard.events.CaseOpened;
import com.payguard.events.EventEnvelope;
import com.payguard.events.EventTypes;
import com.payguard.events.FundsRejected;
import com.payguard.events.FundsReserved;
import com.payguard.events.FundsSettled;
import com.payguard.events.OpenCase;
import com.payguard.events.ReserveFunds;
import com.payguard.events.RiskReason;
import com.payguard.events.RiskScored;
import com.payguard.events.ScoreRisk;
import com.payguard.events.SettleFunds;
import com.payguard.events.Topics;
import com.payguard.payment.api.dto.CreatePaymentRequest;
import com.payguard.payment.client.AccountClient;
import com.payguard.payment.domain.PaymentStatus;
import com.payguard.payment.repository.PaymentRepository;
import com.payguard.payment.service.PaymentCommandService;
import com.payguard.platform.kafka.EventMapper;

/**
 * End-to-end saga over a real Kafka broker and PostgreSQL. A fake "rest of the platform" (account, fraud and case
 * participants) answers the commands, with behaviour chosen by the payment amount:
 * <ul>
 *   <li>500.00 → approved and settled</li>
 *   <li>5000.00 → sent to manual review</li>
 *   <li>7777.00 → declined by fraud</li>
 *   <li>9999.00 → fraud never answers (fail-safe timeout to review)</li>
 *   <li>123456.00 → insufficient funds</li>
 * </ul>
 */
@Testcontainers
@SpringBootTest(properties = {
        "payguard.saga.risk-timeout=3s",
        "payguard.saga.sweep-interval-ms=500",
        "payguard.outbox.poll-interval-ms=50",
        "payguard.security.jwk-set-uri=http://localhost:65535/certs",
        "payguard.security.issuer=http://localhost/realms/payguard",
        "management.tracing.export.enabled=false"
})
class PaymentSagaIT {

    private static final UUID FROM = UUID.fromString("a1000000-0000-4000-8000-000000000001");
    private static final UUID TO = UUID.fromString("b1000000-0000-4000-8000-000000000001");

    @Container
    @ServiceConnection
    @SuppressWarnings({"rawtypes", "resource"})
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine");

    @Container
    @ServiceConnection
    @SuppressWarnings("resource")
    static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.1.0");

    @MockitoBean
    AccountClient accountClient;

    @Autowired
    PaymentCommandService payments;

    @Autowired
    PaymentRepository repository;

    @Autowired
    JdbcClient jdbc;

    @BeforeEach
    void signInAsSanidhya() {
        Jwt jwt = Jwt.withTokenValue("test-token")
                .header("alg", "none")
                .claim("preferred_username", "sanidhya-s")
                .claim("realm_access", Map.of("roles", List.of("CUSTOMER")))
                .build();
        SecurityContextHolder.getContext().setAuthentication(
                new JwtAuthenticationToken(jwt, List.of(new SimpleGrantedAuthority("ROLE_CUSTOMER")), "sanidhya-s"));

        when(accountClient.ownAccount(any())).thenReturn(Optional.of(
                new AccountClient.AccountView(FROM, "sanidhya-s", "CUSTOMER", "INR", "ACTIVE")));
        when(accountClient.publicAccount(any())).thenReturn(Optional.of(
                new AccountClient.PublicAccountView(TO, "Swiggy Instamart", "MERCHANT", "INR", "ACTIVE", "5411")));
    }

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void approvedPaymentIsSettledAndCompleted() {
        UUID id = create("500.00", UUID.randomUUID().toString());
        awaitStatus(id, PaymentStatus.COMPLETED);
        assertThat(repository.findById(id).orElseThrow().getRiskScore()).isEqualTo(0.05);
    }

    @Test
    void reviewDecisionOpensACaseAndWaitsForAnAnalyst() {
        UUID id = create("5000.00", UUID.randomUUID().toString());
        awaitStatus(id, PaymentStatus.IN_REVIEW);
        await().atMost(15, TimeUnit.SECONDS)
                .untilAsserted(() -> assertThat(repository.findById(id).orElseThrow().getCaseId()).isNotNull());
    }

    @Test
    void fraudDeclineReleasesTheHold() {
        UUID id = create("7777.00", UUID.randomUUID().toString());
        awaitStatus(id, PaymentStatus.DECLINED);
        await().atMost(15, TimeUnit.SECONDS)
                .untilAsserted(() -> assertThat(repository.findById(id).orElseThrow().isHoldReleased()).isTrue());
    }

    @Test
    void silentFraudServiceRoutesToReviewNeverApproves() {
        UUID id = create("9999.00", UUID.randomUUID().toString());
        awaitStatus(id, PaymentStatus.IN_REVIEW);
        assertThat(repository.findById(id).orElseThrow().getFailureReason()).isNull();
        assertThat(timeline(id)).contains("FRAUD_SERVICE_TIMEOUT");
    }

    @Test
    void insufficientFundsFailsThePayment() {
        UUID id = create("123456.00", UUID.randomUUID().toString());
        awaitStatus(id, PaymentStatus.FAILED);
        assertThat(repository.findById(id).orElseThrow().getFailureReason()).isEqualTo("INSUFFICIENT_FUNDS");
    }

    @Test
    void retryingWithTheSameIdempotencyKeyNeverCreatesASecondPayment() {
        String key = UUID.randomUUID().toString();
        PaymentCommandService.CreateResult first = payments.create(key, request("500.00"), "10.0.0.1");
        PaymentCommandService.CreateResult second = payments.create(key, request("500.00"), "10.0.0.1");
        PaymentCommandService.CreateResult third = payments.create(key, request("500"), "10.0.0.1");

        assertThat(first.replayed()).isFalse();
        assertThat(second.replayed()).isTrue();
        assertThat(third.replayed()).isTrue();
        assertThat(second.payment().id()).isEqualTo(first.payment().id());
        Long rows = jdbc.sql("SELECT count(*) FROM payment WHERE id = :id")
                .param("id", first.payment().id()).query(Long.class).single();
        assertThat(rows).isEqualTo(1L);
    }

    private UUID create(String amount, String key) {
        return payments.create(key, request(amount), "10.0.0.1").payment().id();
    }

    private static CreatePaymentRequest request(String amount) {
        return new CreatePaymentRequest(FROM, TO, amount, "INR", "Integration test", "WEB", "dev-it", null, "IN");
    }

    private void awaitStatus(UUID id, PaymentStatus expected) {
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofMillis(200))
                .untilAsserted(() -> assertThat(repository.findById(id).orElseThrow().getStatus()).isEqualTo(expected));
    }

    private List<String> timeline(UUID id) {
        return jdbc.sql("SELECT coalesce(reason, to_status) FROM payment_status_history WHERE payment_id = :id")
                .param("id", id).query(String.class).list();
    }

    /** Fake account, fraud and case services: consume the saga commands and answer like the real ones. */
    @TestConfiguration
    static class FakeParticipants {

        private final EventMapper events;
        private final KafkaTemplate<String, String> kafka;

        FakeParticipants(EventMapper events, KafkaTemplate<String, String> kafka) {
            this.events = events;
            this.kafka = kafka;
        }

        @KafkaListener(topics = Topics.ACCOUNT_COMMANDS, groupId = "fake-account-service")
        public void onAccountCommand(ConsumerRecord<String, String> record) throws Exception {
            EventEnvelope command = events.readEnvelope(record.value());
            switch (command.eventType()) {
                case EventTypes.RESERVE_FUNDS -> {
                    ReserveFunds reserve = events.payload(command, ReserveFunds.class);
                    if (reserve.amountMinor() > 10_000_000L) {
                        reply(command, Topics.ACCOUNT_EVENTS, EventTypes.FUNDS_REJECTED, reserve.paymentId(),
                                new FundsRejected(reserve.paymentId(), reserve.accountId(),
                                        FundsRejected.Reason.INSUFFICIENT_FUNDS));
                    } else {
                        reply(command, Topics.ACCOUNT_EVENTS, EventTypes.FUNDS_RESERVED, reserve.paymentId(),
                                new FundsReserved(reserve.paymentId(), reserve.accountId(), UUID.randomUUID(),
                                        reserve.amountMinor(), reserve.currency(), 1_000_000L));
                    }
                }
                case EventTypes.SETTLE_FUNDS -> {
                    SettleFunds settle = events.payload(command, SettleFunds.class);
                    reply(command, Topics.ACCOUNT_EVENTS, EventTypes.FUNDS_SETTLED, settle.paymentId(),
                            new FundsSettled(settle.paymentId(), UUID.randomUUID(), settle.fromAccountId(),
                                    settle.toAccountId(), settle.amountMinor(), settle.currency()));
                }
                case EventTypes.RELEASE_FUNDS -> {
                    var release = events.payload(command, com.payguard.events.ReleaseFunds.class);
                    reply(command, Topics.ACCOUNT_EVENTS, EventTypes.FUNDS_RELEASED, release.paymentId(),
                            new com.payguard.events.FundsReleased(release.paymentId(), release.accountId(),
                                    UUID.randomUUID(), 0L, "INR"));
                }
                default -> {
                }
            }
        }

        @KafkaListener(topics = Topics.RISK_COMMANDS, groupId = "fake-fraud-service")
        public void onRiskCommand(ConsumerRecord<String, String> record) throws Exception {
            EventEnvelope command = events.readEnvelope(record.value());
            ScoreRisk score = events.payload(command, ScoreRisk.class);
            RiskScored.Decision decision;
            double risk;
            if (score.amountMinor() == 999_900L) {
                return; // fraud-service is "down": no answer at all
            } else if (score.amountMinor() == 500_000L) {
                decision = RiskScored.Decision.REVIEW;
                risk = 0.55;
            } else if (score.amountMinor() == 777_700L) {
                decision = RiskScored.Decision.DECLINE;
                risk = 0.93;
            } else {
                decision = RiskScored.Decision.APPROVE;
                risk = 0.05;
            }
            reply(command, Topics.RISK_EVENTS, EventTypes.RISK_SCORED, score.paymentId(),
                    new RiskScored(score.paymentId(), risk, decision,
                            List.of(new RiskReason("amount_log", "test reason", 0.1)), List.of(), "test-model",
                            1.0, Map.of("amount_log", 1.0)));
        }

        @KafkaListener(topics = Topics.CASE_COMMANDS, groupId = "fake-case-service")
        public void onCaseCommand(ConsumerRecord<String, String> record) throws Exception {
            EventEnvelope command = events.readEnvelope(record.value());
            OpenCase open = events.payload(command, OpenCase.class);
            reply(command, Topics.CASE_EVENTS, EventTypes.CASE_OPENED, open.paymentId(),
                    new CaseOpened(UUID.randomUUID(), open.paymentId(), "MEDIUM", java.time.Instant.now()));
        }

        private void reply(EventEnvelope cause, String topic, String type, UUID paymentId, Object payload)
                throws Exception {
            EventEnvelope envelope = events.newEnvelope(type, paymentId.toString(), paymentId.toString(),
                    cause.eventId(), payload);
            kafka.send(topic, paymentId.toString(), events.toJson(envelope)).get(10, TimeUnit.SECONDS);
        }
    }
}
