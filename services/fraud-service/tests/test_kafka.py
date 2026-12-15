"""Consumer semantics without a broker: idempotency, retries, DLT, tracing and the feedback loop."""

import json
from typing import Any

from app.clock import to_epoch_ms
from app.features.store import PaymentAttempt
from app.feedback import LABELS_STREAM, features_key
from app.kafka.consumer import RecordProcessor
from app.kafka.envelope import GROUP_FEEDBACK, GROUP_SCORING
from app.kafka.handlers import FeedbackHandler, RiskCommandHandler
from app.schemas import EventEnvelope
from factories import (
    BASE_TIME,
    SANIDHYA_INR,
    SWIGGY_INSTAMART,
    FakeRecord,
    RecordingProducer,
    build_scoring_stack,
    case_resolved_payload,
    envelope,
    make_command,
    payment_status_payload,
    record_for,
    score_risk_payload,
)

TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736"


class FlakyHandler:
    def __init__(self, failures: int) -> None:
        self.failures = failures
        self.calls = 0

    async def __call__(self, event: EventEnvelope) -> str:
        self.calls += 1
        if self.calls <= self.failures:
            raise ConnectionError(f"transient failure {self.calls}")
        return "success"


def processor(redis: Any, producer: RecordingProducer, handler: Any, group: str = GROUP_SCORING) -> RecordProcessor:
    return RecordProcessor(
        group_id=group, redis=redis, producer=producer, handler=handler, max_retries=3, backoff_seconds=0.001
    )


async def test_scores_and_propagates_the_trace(redis: Any) -> None:
    producer = RecordingProducer()
    handler = RiskCommandHandler(build_scoring_stack(redis).scoring, producer)
    record = record_for(envelope("ScoreRisk", score_risk_payload()))
    record.headers.append(("traceparent", f"00-{TRACE_ID}-00f067aa0ba902b7-01".encode()))

    assert await processor(redis, producer, handler).process(record) == "success"

    [sent] = producer.sent
    headers = dict(sent.headers)
    assert headers["traceparent"].decode().split("-")[1] == TRACE_ID


async def test_duplicates_are_skipped(redis: Any) -> None:
    producer = RecordingProducer()
    handler = RiskCommandHandler(build_scoring_stack(redis).scoring, producer)
    record = record_for(envelope("ScoreRisk", score_risk_payload()))
    consumer = processor(redis, producer, handler)
    assert await consumer.process(record) == "success"
    assert await consumer.process(record) == "duplicate"
    assert len(producer.sent) == 1


async def test_transient_failures_are_retried(redis: Any) -> None:
    handler = FlakyHandler(failures=2)
    producer = RecordingProducer()
    assert await processor(redis, producer, handler).process(record_for(envelope("ScoreRisk", {}))) == "success"
    assert handler.calls == 3
    assert producer.sent == []


async def test_exhausted_retries_go_to_the_dead_letter_topic(redis: Any) -> None:
    handler = FlakyHandler(failures=99)
    producer = RecordingProducer()
    event = envelope("ScoreRisk", {})
    record = record_for(event)

    assert await processor(redis, producer, handler).process(record) == "dlt"

    assert handler.calls == 4  # first attempt + 3 retries
    [dead] = producer.sent
    headers = dict(dead.headers)
    assert dead.topic == "payguard.risk.commands.DLT"
    assert dead.value == record.value
    assert dead.key == record.key
    assert b"transient failure 4" in headers["kafka_dlt-exception-message"]
    assert headers["kafka_dlt-original-topic"] == b"payguard.risk.commands"
    assert int.from_bytes(headers["kafka_dlt-original-offset"], "big") == record.offset
    assert int.from_bytes(headers["kafka_dlt-original-partition"], "big") == record.partition
    assert headers["kafka_dlt-original-consumer-group"] == b"fraud-service"
    assert headers["eventType"] == b"ScoreRisk"
    # Not marked as processed, so a replay from the DLT is handled again.
    assert await redis.exists(f"fraud:processed:{GROUP_SCORING}:{event['eventId']}") == 0


async def test_poison_messages_skip_retries(redis: Any) -> None:
    handler = FlakyHandler(failures=0)
    producer = RecordingProducer()
    assert await processor(redis, producer, handler).process(FakeRecord(value=b"{not json")) == "dlt"
    assert handler.calls == 0
    assert producer.sent[0].topic == "payguard.risk.commands.DLT"


async def test_invalid_score_risk_payload_is_dead_lettered_without_retries(redis: Any) -> None:
    producer = RecordingProducer()
    handler = RiskCommandHandler(build_scoring_stack(redis).scoring, producer)
    record = record_for(envelope("ScoreRisk", score_risk_payload(amountMinor=0)))
    assert await processor(redis, producer, handler).process(record) == "dlt"
    [dead] = producer.sent
    assert b"invalid ScoreRisk payload" in dict(dead.headers)["kafka_dlt-exception-message"]


async def test_completed_payments_update_the_profile(redis: Any) -> None:
    stack = build_scoring_stack(redis)
    handler = FeedbackHandler(stack.engine, stack.feedback)
    consumer = processor(redis, RecordingProducer(), handler, GROUP_FEEDBACK)
    completed = payment_status_payload()
    status_record = record_for(envelope("PaymentStatusChanged", completed), topic="payguard.payment.events")
    assert await consumer.process(status_record) == "success"

    pending = record_for(
        envelope("PaymentStatusChanged", payment_status_payload(status="PENDING")), topic="payguard.payment.events"
    )
    assert await consumer.process(pending) == "skipped"

    attempt = PaymentAttempt(
        payment_id="p-next",
        customer_id="sanidhya-s",
        from_account_id=SANIDHYA_INR,
        to_account_id=SWIGGY_INSTAMART,
        amount_minor=125_050,
        currency="INR",
        channel="WEB",
        merchant_category="5411",
        device_id="dev-sanidhya-1",
        ip_address="49.36.10.20",
        country="IN",
        occurred_at_ms=to_epoch_ms(BASE_TIME) + 60_000,
    )
    features = await stack.engine.compute(attempt)
    assert features["history_count_log"] > 0
    assert (features["is_new_beneficiary"], features["is_new_device"], features["is_new_country"]) == (0.0, 0.0, 0.0)

    # Same payment completing again (different event id) is applied once.
    again = record_for(envelope("PaymentStatusChanged", completed), topic="payguard.payment.events")
    assert await consumer.process(again) == "duplicate"


async def test_resolved_cases_become_labels_with_scoring_time_features(redis: Any) -> None:
    stack = build_scoring_stack(redis)
    command = make_command()
    await stack.scoring.score(command, dry_run=False)
    assert await redis.exists(features_key(command.payment_id)) == 1

    handler = FeedbackHandler(stack.engine, stack.feedback)
    consumer = processor(redis, RecordingProducer(), handler, GROUP_FEEDBACK)
    resolved = envelope("CaseResolved", case_resolved_payload(command.payment_id), source="case-service")
    assert await consumer.process(record_for(resolved, topic="payguard.case.events")) == "success"

    [(entry_id, fields)] = await redis.xrange(LABELS_STREAM)
    assert entry_id
    assert fields["label"] == "1"
    assert fields["paymentId"] == command.payment_id
    assert set(json.loads(fields["features"])) >= {"velocity_1m", "amount_log"}

    unknown = envelope("CaseResolved", case_resolved_payload("00000000-0000-4000-8000-000000000000"))
    assert await consumer.process(record_for(unknown, topic="payguard.case.events")) == "skipped"
    opened = envelope("CaseOpened", {"caseId": "c", "paymentId": "p", "priority": "LOW", "slaDueAt": "x"})
    assert await consumer.process(record_for(opened, topic="payguard.case.events")) == "skipped"
