"""Contract tests against ../../contracts/events/*.schema.json (the cross-team source of truth)."""

import json
import uuid
from typing import Any

from app.kafka.envelope import TOPIC_RISK_EVENTS
from app.kafka.handlers import RiskCommandHandler
from app.schemas import CaseResolved, EventEnvelope, PaymentStatusChanged, ScoreRisk
from factories import (
    AJIT_INR,
    RecordingProducer,
    assert_valid,
    build_scoring_stack,
    case_resolved_payload,
    envelope,
    payment_status_payload,
    score_risk_payload,
)


def test_score_risk_examples_match_schema_and_model() -> None:
    full = score_risk_payload()
    assert_valid("score-risk.schema.json", full)
    ScoreRisk.model_validate(full)

    minimal = score_risk_payload(merchantCategory=None, deviceId=None, ipAddress=None, country=None)
    assert_valid("score-risk.schema.json", minimal)
    parsed = ScoreRisk.model_validate(minimal)
    assert (parsed.merchant_category, parsed.device_id, parsed.country) == (None, None, None)


def test_java_style_nanosecond_timestamps_are_accepted() -> None:
    parsed = ScoreRisk.model_validate(score_risk_payload(initiatedAt="2026-12-09T10:15:30.123456789Z"))
    assert parsed.initiated_at.microsecond == 123456


async def test_risk_scored_event_matches_the_contract(redis: Any) -> None:
    producer = RecordingProducer()
    handler = RiskCommandHandler(build_scoring_stack(redis).scoring, producer)
    command = envelope("ScoreRisk", score_risk_payload())
    assert_valid("envelope.schema.json", command)
    assert_valid("score-risk.schema.json", command["payload"])

    assert await handler(EventEnvelope.model_validate(command)) == "success"

    [sent] = producer.sent
    payment_id = command["payload"]["paymentId"]
    assert sent.topic == TOPIC_RISK_EVENTS
    assert sent.key == payment_id.encode()
    assert dict(sent.headers)["eventType"] == b"RiskScored"
    event = json.loads(sent.value or b"{}")
    assert_valid("envelope.schema.json", event)
    assert_valid("risk-scored.schema.json", event["payload"])
    assert event["eventType"] == "RiskScored"
    assert event["source"] == "fraud-service"
    assert event["correlationId"] == event["aggregateId"] == payment_id
    assert event["causationId"] == command["eventId"]
    assert uuid.UUID(event["eventId"]).version == 7
    assert event["payload"]["paymentId"] == payment_id


async def test_declined_and_reviewed_payloads_match_the_contract(redis: Any) -> None:
    producer = RecordingProducer()
    handler = RiskCommandHandler(build_scoring_stack(redis).scoring, producer)
    await handler(EventEnvelope.model_validate(envelope("ScoreRisk", score_risk_payload(country="KP"))))
    # A different payer: a KP payment followed by an IN one on the same account is impossible travel.
    high_value = score_risk_payload(amountMinor=60_000_000, fromAccountId=AJIT_INR, customerId="ajit-m")
    await handler(EventEnvelope.model_validate(envelope("ScoreRisk", high_value)))
    payloads = [json.loads(sent.value or b"{}")["payload"] for sent in producer.sent]
    for payload in payloads:
        assert_valid("risk-scored.schema.json", payload)
    assert [payload["decision"] for payload in payloads] == ["DECLINE", "REVIEW"]
    assert payloads[1]["rulesTriggered"] == ["HIGH_VALUE"]


def test_feedback_event_examples_match_schemas_and_models() -> None:
    status = payment_status_payload()
    assert_valid("payment-status-changed.schema.json", status)
    PaymentStatusChanged.model_validate(status)

    resolved = case_resolved_payload(status["paymentId"])
    assert_valid("case-resolved.schema.json", resolved)
    CaseResolved.model_validate(resolved)
    assert_valid("envelope.schema.json", envelope("CaseResolved", resolved, source="case-service"))
