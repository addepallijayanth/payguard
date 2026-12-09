package com.payguard.payment.service;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import com.payguard.payment.api.dto.CreatePaymentRequest;
import com.payguard.payment.api.dto.PaymentResponse;
import com.payguard.payment.client.AccountClient;
import com.payguard.payment.client.AccountClient.AccountView;
import com.payguard.payment.client.AccountClient.PublicAccountView;
import com.payguard.payment.config.JsonCodec;
import com.payguard.payment.config.PaymentMetrics;
import com.payguard.payment.config.SagaProperties;
import com.payguard.payment.domain.Payment;
import com.payguard.payment.domain.PaymentStatusChange;
import com.payguard.payment.idempotency.IdempotencyService;
import com.payguard.payment.idempotency.IdempotencyService.StoredRequest;
import com.payguard.payment.repository.PaymentRepository;
import com.payguard.payment.saga.PaymentTransitions;
import com.payguard.payment.saga.SagaCommands;
import com.payguard.platform.id.UuidV7;
import com.payguard.platform.money.Money;
import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.web.ApiException;

/**
 * Creates payments. Validation calls to account-service happen BEFORE the database transaction (no locks held
 * during network calls); then one transaction claims the idempotency key, stores the payment, writes the first
 * saga command and the status event to the outbox, and stores the response for replays.
 */
@Service
public class PaymentCommandService {

    public record CreateResult(PaymentResponse payment, boolean replayed) {
    }

    private final IdempotencyService idempotency;
    private final AccountClient accounts;
    private final PaymentRepository payments;
    private final PaymentTransitions transitions;
    private final SagaCommands commands;
    private final PaymentMapper mapper;
    private final JsonCodec json;
    private final SagaProperties saga;
    private final PaymentMetrics metrics;
    private final TransactionTemplate transactions;

    public PaymentCommandService(IdempotencyService idempotency, AccountClient accounts, PaymentRepository payments,
                                 PaymentTransitions transitions, SagaCommands commands, PaymentMapper mapper,
                                 JsonCodec json, SagaProperties saga, PaymentMetrics metrics,
                                 TransactionTemplate transactions) {
        this.idempotency = idempotency;
        this.accounts = accounts;
        this.payments = payments;
        this.transitions = transitions;
        this.commands = commands;
        this.mapper = mapper;
        this.json = json;
        this.saga = saga;
        this.metrics = metrics;
        this.transactions = transactions;
    }

    public CreateResult create(String idempotencyKey, CreatePaymentRequest request, String clientIp) {
        IdempotencyService.validateKey(idempotencyKey);
        String customerId = CurrentUser.username();
        String requestHash = IdempotencyService.hash(request);

        Optional<CreateResult> replay = replayIfKnown(customerId, idempotencyKey, requestHash);
        if (replay.isPresent()) {
            return replay.get();
        }

        Money money = Money.parse(request.amount(), request.currency());
        if (request.fromAccountId().equals(request.toAccountId())) {
            throw ApiException.unprocessable("SAME_ACCOUNT", "Source and destination accounts must be different");
        }
        AccountView source = accounts.ownAccount(request.fromAccountId())
                .orElseThrow(() -> ApiException.unprocessable("SOURCE_ACCOUNT_NOT_FOUND",
                        "The source account does not exist or does not belong to you"));
        if (!"ACTIVE".equals(source.status())) {
            throw ApiException.unprocessable("SOURCE_ACCOUNT_NOT_ACTIVE", "The source account is " + source.status());
        }
        if (!source.currency().equals(money.currency())) {
            throw ApiException.unprocessable("CURRENCY_MISMATCH",
                    "The source account holds " + source.currency() + ", not " + money.currency());
        }
        PublicAccountView destination = accounts.publicAccount(request.toAccountId())
                .orElseThrow(() -> ApiException.unprocessable("DESTINATION_ACCOUNT_NOT_FOUND",
                        "The destination account does not exist"));
        if ("CLOSED".equals(destination.status())) {
            throw ApiException.unprocessable("DESTINATION_ACCOUNT_CLOSED", "The destination account is closed");
        }
        if (!destination.currency().equals(money.currency())) {
            throw ApiException.unprocessable("CURRENCY_MISMATCH",
                    "The destination account holds " + destination.currency() + ", not " + money.currency());
        }

        String ip = request.ipAddress() != null ? request.ipAddress() : clientIp;
        return transactions.execute(status -> {
            if (!idempotency.tryClaim(customerId, idempotencyKey, requestHash)) {
                // A concurrent duplicate committed first: answer exactly like it did.
                return replayIfKnown(customerId, idempotencyKey, requestHash)
                        .orElseThrow(() -> ApiException.conflict("IDEMPOTENCY_KEY_IN_USE",
                                "A request with this Idempotency-Key is still being processed"));
            }
            Payment payment = Payment.initiate(UuidV7.generate(), customerId, request.fromAccountId(),
                    request.toAccountId(), money.minor(), money.currency(), request.description(),
                    request.channelOrDefault(), request.deviceId(), ip, request.country(),
                    destination.merchantCategory(), Instant.now().plus(saga.reserveTimeout()));
            payments.save(payment);
            transitions.recordCreated(payment);
            commands.reserveFunds(payment, null);

            PaymentResponse response = mapper.toResponse(payment, List.of(
                    new PaymentStatusChange(UuidV7.generate(), payment.getId(), null, payment.getStatus(), null)));
            idempotency.complete(customerId, idempotencyKey, HttpStatus.ACCEPTED.value(), json.write(response),
                    payment.getId());
            return new CreateResult(response, false);
        });
    }

    private Optional<CreateResult> replayIfKnown(String customerId, String key, String requestHash) {
        Optional<StoredRequest> stored = idempotency.find(customerId, key);
        if (stored.isEmpty()) {
            return Optional.empty();
        }
        StoredRequest previous = stored.get();
        if (!previous.requestHash().equals(requestHash)) {
            throw ApiException.unprocessable("IDEMPOTENCY_KEY_REUSED",
                    "This Idempotency-Key was already used with a different request body");
        }
        if (!previous.completed()) {
            throw ApiException.conflict("IDEMPOTENCY_KEY_IN_USE",
                    "A request with this Idempotency-Key is still being processed");
        }
        metrics.idempotentReplay();
        return Optional.of(new CreateResult(json.read(previous.responseBody(), PaymentResponse.class), true));
    }
}
