"""Pydantic v2 models for the REST API and Kafka payloads (camelCase on the wire)."""

from datetime import UTC, datetime
from enum import StrEnum
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    PlainSerializer,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from app.clock import format_instant, parse_instant, utc_now
from app.ids import new_event_id


class CamelModel(BaseModel):
    """Base model: snake_case in Python, camelCase in JSON, both accepted on input.

    ``validate_by_name`` + ``validate_by_alias`` is the pydantic >= 2.11 equivalent of
    ``populate_by_name=True``; ``serialize_by_alias`` makes every dump camelCase by default.
    """

    model_config = ConfigDict(
        alias_generator=to_camel,
        validate_by_name=True,
        validate_by_alias=True,
        serialize_by_alias=True,
    )


def _canonical_uuid(value: str) -> str:
    return str(UUID(value))


def _coerce_instant(value: Any) -> Any:
    return parse_instant(value) if isinstance(value, str) else value


def _ensure_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


UuidStr = Annotated[str, AfterValidator(_canonical_uuid)]
Instant = Annotated[
    datetime,
    BeforeValidator(_coerce_instant),
    AfterValidator(_ensure_utc),
    PlainSerializer(format_instant, return_type=str),
]
Channel = Literal["WEB", "MOBILE", "API", "CARD"]


class Decision(StrEnum):
    APPROVE = "APPROVE"
    REVIEW = "REVIEW"
    DECLINE = "DECLINE"


class RuleAction(StrEnum):
    REVIEW = "REVIEW"
    DECLINE = "DECLINE"


# --------------------------------------------------------------------------- events


class Reason(CamelModel):
    code: str
    description: str
    contribution: float


class ScoreRisk(CamelModel):
    """``ScoreRisk`` command payload (contracts/events/score-risk.schema.json)."""

    payment_id: UuidStr
    customer_id: str = Field(min_length=1)
    from_account_id: UuidStr
    to_account_id: UuidStr
    amount_minor: int = Field(ge=1)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    channel: Channel
    merchant_category: str | None = Field(default=None, pattern=r"^[0-9]{4}$")
    device_id: str | None = Field(default=None, max_length=64)
    ip_address: str | None = Field(default=None, max_length=45)
    country: str | None = Field(default=None, pattern=r"^[A-Z]{2}$")
    initiated_at: Instant


class WhatIfScoreRequest(ScoreRisk):
    """Body of ``POST /api/fraud/score``: a ScoreRisk payload where the ids/time may be omitted."""

    payment_id: UuidStr = Field(default_factory=new_event_id)
    channel: Channel = "WEB"
    initiated_at: Instant = Field(default_factory=utc_now)


class RiskScored(CamelModel):
    """``RiskScored`` event payload and what-if response (risk-scored.schema.json)."""

    payment_id: str
    score: float = Field(ge=0.0, le=1.0)
    decision: Decision
    reasons: list[Reason]
    rules_triggered: list[str]
    model_version: str
    latency_ms: float = Field(ge=0.0)
    features: dict[str, float]


class EventEnvelope(CamelModel):
    """Incoming envelope (tolerant reader: only id, type and payload are mandatory)."""

    event_id: str = Field(min_length=1)
    event_type: str = Field(min_length=1)
    event_version: int = 1
    occurred_at: str | None = None
    source: str | None = None
    correlation_id: str | None = None
    causation_id: str | None = None
    aggregate_id: str | None = None
    payload: dict[str, Any]


class PaymentStatusChanged(CamelModel):
    payment_id: str
    customer_id: str
    from_account_id: str
    to_account_id: str
    amount_minor: int = Field(ge=1)
    currency: str
    previous_status: str | None = None
    status: str
    reason: str | None = None
    risk_score: float | None = None
    decision: str | None = None
    channel: str
    merchant_category: str | None = None
    country: str | None = None
    device_id: str | None = None
    case_id: str | None = None
    created_at: Instant
    updated_at: Instant


class CaseResolved(CamelModel):
    case_id: str
    payment_id: str
    resolution: Literal["APPROVED", "DECLINED"]
    decided_by: str
    note: str | None = None
    confirmed_fraud: bool


# --------------------------------------------------------------------------- rules


class Thresholds(CamelModel):
    review: float = Field(ge=0.0, le=1.0)
    decline: float = Field(ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _review_below_decline(self) -> "Thresholds":
        if self.review >= self.decline:
            raise ValueError("thresholds.review must be lower than thresholds.decline")
        return self


class RuleDefinition(CamelModel):
    id: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    description: str = Field(min_length=1, max_length=200)
    when: str = Field(min_length=1, max_length=500)
    action: RuleAction
    enabled: bool = True


class RulesConfig(CamelModel):
    """Shape of ``GET/PUT /api/fraud/rules`` and of ``rules.yaml``."""

    version: int = Field(default=1, ge=1)
    thresholds: Thresholds
    blocked_countries: list[str] = Field(default_factory=list, max_length=250)
    rules: list[RuleDefinition] = Field(max_length=100)

    @field_validator("blocked_countries")
    @classmethod
    def _normalise_countries(cls, values: list[str]) -> list[str]:
        normalised: list[str] = []
        for value in values:
            code = value.strip().upper()
            if len(code) != 2 or not code.isalpha() or not code.isascii():
                raise ValueError(f"'{value}' is not an ISO-3166 alpha-2 country code")
            if code not in normalised:
                normalised.append(code)
        return normalised

    @field_validator("rules")
    @classmethod
    def _unique_ids(cls, rules: list[RuleDefinition]) -> list[RuleDefinition]:
        seen: set[str] = set()
        for rule in rules:
            if rule.id in seen:
                raise ValueError(f"duplicate rule id '{rule.id}'")
            seen.add(rule.id)
        return rules


# --------------------------------------------------------------------------- read models


class ModelMetrics(CamelModel):
    pr_auc: float | None = None
    roc_auc: float | None = None
    precision: float | None = None
    recall: float | None = None
    f1: float | None = None
    threshold: float | None = None


class ModelInfo(CamelModel):
    version: str
    trained_at: str | None
    algorithm: str
    features: list[str]
    thresholds: Thresholds
    metrics: ModelMetrics
    training_rows: int
    fraud_rate: float | None


class NetworkNode(CamelModel):
    id: str
    type: Literal["ACCOUNT", "DEVICE", "IP"]
    label: str
    risk: float


class NetworkEdge(CamelModel):
    source: str
    target: str
    type: Literal["USED_DEVICE", "USED_IP"]


class NetworkGraph(CamelModel):
    account_id: str
    linked_account_count: int
    nodes: list[NetworkNode]
    edges: list[NetworkEdge]


DriftStatus = Literal["OK", "WARN", "ALERT"]


class FeatureDrift(CamelModel):
    feature: str
    psi: float
    status: DriftStatus


class DriftReport(CamelModel):
    computed_at: Instant
    sample_size: int
    features: list[FeatureDrift]


class HealthResponse(CamelModel):
    status: Literal["UP", "DOWN"]
    redis: Literal["UP", "DOWN"]
    kafka: Literal["UP", "STARTING", "DOWN", "DISABLED"]
    model_loaded: bool
    model_version: str
    rules_version: int


class FieldError(CamelModel):
    field: str
    message: str


class ProblemDetail(CamelModel):
    """RFC 9457 problem details (contracts section 1)."""

    type: str = "about:blank"
    title: str
    status: int
    detail: str | None = None
    instance: str | None = None
    correlation_id: str | None = None
    errors: list[FieldError] | None = None
