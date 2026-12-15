"""Test data builders (seed IDs from contracts section 5)."""

import json
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import cache
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from app.clock import format_instant, from_epoch_ms, parse_instant, to_epoch_ms
from app.config import Settings
from app.features.engine import FeatureEngine
from app.features.redis_store import RedisFeatureStore
from app.features.store import CompletedPayment, PaymentAttempt
from app.feedback import FeedbackStore
from app.model.scorer import HeuristicRiskModel
from app.rules.engine import load_rules_file
from app.rules.manager import RulesManager
from app.schemas import ScoreRisk
from app.scoring import ScoringService

SANIDHYA_INR = "a1000000-0000-4000-8000-000000000001"  # PG-000-01-IN
AJIT_INR = "a1000000-0000-4000-8000-000000000002"  # PG-000-02-IN
JYESTA_INR = "a1000000-0000-4000-8000-000000000003"  # PG-000-03-IN
ROHAN_INR = "a1000000-0000-4000-8000-000000000006"  # PG-000-06-IN
SWIGGY_INSTAMART = "b1000000-0000-4000-8000-000000000001"  # PGM-000-01-IN, MCC 5411
GOOGLE_PLAY = "b1000000-0000-4000-8000-000000000008"  # PGM-000-08-IN, MCC 5815
BASE_TIME = datetime(2026, 12, 9, 10, 0, tzinfo=UTC)
BASE_MS = to_epoch_ms(BASE_TIME)
SECOND = 1_000
MINUTE = 60 * SECOND
HOUR = 60 * MINUTE


def new_id() -> str:
    return str(uuid.uuid4())


def make_attempt(offset_ms: int = 0, **overrides: Any) -> PaymentAttempt:
    values: dict[str, Any] = {
        "payment_id": new_id(),
        "customer_id": "sanidhya-s",
        "from_account_id": SANIDHYA_INR,
        "to_account_id": SWIGGY_INSTAMART,
        "amount_minor": 125_050,
        "currency": "INR",
        "channel": "WEB",
        "merchant_category": "5411",
        "device_id": "dev-sanidhya-1",
        "ip_address": "49.36.10.20",
        "country": "IN",
        "occurred_at_ms": BASE_MS + offset_ms,
    }
    values.update(overrides)
    return PaymentAttempt(**values)


def completed_from(attempt: PaymentAttempt) -> CompletedPayment:
    return CompletedPayment(
        payment_id=attempt.payment_id,
        from_account_id=attempt.from_account_id,
        to_account_id=attempt.to_account_id,
        amount_minor=attempt.amount_minor,
        device_id=attempt.device_id,
        country=attempt.country,
        occurred_at_ms=attempt.occurred_at_ms,
    )


def score_risk_payload(**overrides: Any) -> dict[str, Any]:
    """A ScoreRisk payload as payment-service publishes it (camelCase)."""
    payload: dict[str, Any] = {
        "paymentId": new_id(),
        "customerId": "sanidhya-s",
        "fromAccountId": SANIDHYA_INR,
        "toAccountId": SWIGGY_INSTAMART,
        "amountMinor": 125_050,
        "currency": "INR",
        "channel": "WEB",
        "merchantCategory": "5411",
        "deviceId": "dev-sanidhya-1",
        "ipAddress": "49.36.10.20",
        "country": "IN",
        "initiatedAt": format_instant(BASE_TIME),
    }
    payload.update(overrides)
    return payload


def make_command(**overrides: Any) -> ScoreRisk:
    return ScoreRisk.model_validate(score_risk_payload(**overrides))


def at(offset_ms: int) -> str:
    return format_instant(from_epoch_ms(BASE_MS + offset_ms))


def envelope(event_type: str, payload: dict[str, Any], **overrides: Any) -> dict[str, Any]:
    """An event envelope as the Java services publish it."""
    aggregate = str(payload.get("paymentId", new_id()))
    data: dict[str, Any] = {
        "eventId": new_id(),
        "eventType": event_type,
        "eventVersion": 1,
        "occurredAt": format_instant(BASE_TIME),
        "source": "payment-service",
        "correlationId": aggregate,
        "causationId": None,
        "aggregateId": aggregate,
        "payload": payload,
    }
    data.update(overrides)
    return data


def payment_status_payload(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "paymentId": new_id(),
        "customerId": "sanidhya-s",
        "fromAccountId": SANIDHYA_INR,
        "toAccountId": SWIGGY_INSTAMART,
        "amountMinor": 125_050,
        "currency": "INR",
        "previousStatus": "APPROVED",
        "status": "COMPLETED",
        "reason": None,
        "riskScore": 0.04,
        "decision": "APPROVE",
        "channel": "WEB",
        "merchantCategory": "5411",
        "country": "IN",
        "deviceId": "dev-sanidhya-1",
        "caseId": None,
        "createdAt": format_instant(BASE_TIME),
        "updatedAt": at(2 * SECOND),
    }
    payload.update(overrides)
    return payload


def case_resolved_payload(payment_id: str, **overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "caseId": new_id(),
        "paymentId": payment_id,
        "resolution": "DECLINED",
        "decidedBy": "deepika-p",
        "note": "Confirmed with the customer",
        "confirmedFraud": True,
    }
    payload.update(overrides)
    return payload


@dataclass
class FakeRecord:
    """Duck-types aiokafka's ConsumerRecord for the attributes the consumer uses."""

    value: bytes | None
    topic: str = "payguard.risk.commands"
    partition: int = 3
    offset: int = 42
    timestamp: int = BASE_MS
    timestamp_type: int = 0
    key: bytes | None = b"a1000000-0000-4000-8000-000000000001"
    headers: list[tuple[str, bytes]] = field(default_factory=list)


def record_for(event: dict[str, Any], **overrides: Any) -> FakeRecord:
    headers = [("eventType", str(event["eventType"]).encode())]
    return FakeRecord(value=json.dumps(event).encode(), headers=headers, **overrides)


@dataclass
class SentRecord:
    topic: str
    value: bytes | None
    key: bytes | None
    headers: list[tuple[str, bytes]]


class RecordingProducer:
    def __init__(self) -> None:
        self.sent: list[SentRecord] = []

    async def send_and_wait(
        self,
        topic: str,
        value: bytes | None = None,
        key: bytes | None = None,
        partition: int | None = None,
        timestamp_ms: int | None = None,
        headers: list[tuple[str, bytes]] | None = None,
    ) -> None:
        self.sent.append(SentRecord(topic, value, key, list(headers or [])))


@dataclass(frozen=True)
class ScoringStack:
    scoring: ScoringService
    engine: FeatureEngine
    feedback: FeedbackStore


def build_scoring_stack(redis: Any) -> ScoringStack:
    """Scoring over (fake) Redis with the default rules and the heuristic model."""
    engine = FeatureEngine(RedisFeatureStore(redis))
    feedback = FeedbackStore(redis, drift_window_size=5000)
    rules = RulesManager(redis, load_rules_file(Settings().rules_file), poll_interval_seconds=10)
    return ScoringStack(ScoringService(engine, rules, HeuristicRiskModel(), feedback), engine, feedback)


# --------------------------------------------------------------------------- JSON Schemas

CONTRACTS_DIR = Path(__file__).resolve().parents[3] / "contracts" / "events"
_STRICT_DATE_TIME = FormatChecker()


@_STRICT_DATE_TIME.checks("date-time", raises=ValueError)
def _is_date_time(value: object) -> bool:
    if not isinstance(value, str):
        return True
    if "T" not in value or not (value.endswith("Z") or value[-6] in "+-"):
        raise ValueError(f"{value!r} is not an RFC 3339 date-time")
    parse_instant(value)
    return True


@cache
def schema_validator(name: str) -> Draft202012Validator:
    path = CONTRACTS_DIR / name
    if not path.is_file():
        pytest.skip(f"contract schema {path} not found (run the tests from the repository checkout)")
    schema = json.loads(path.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=_STRICT_DATE_TIME)


def assert_valid(schema_name: str, instance: Any) -> None:
    errors = sorted(schema_validator(schema_name).iter_errors(instance), key=lambda error: list(error.path))
    assert not errors, "; ".join(f"{list(error.path)}: {error.message}" for error in errors)
