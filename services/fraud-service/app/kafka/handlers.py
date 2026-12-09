"""Event handlers: ScoreRisk -> RiskScored, and the profile/label feedback consumers."""

import logging

from pydantic import ValidationError

from app.clock import to_epoch_ms
from app.features.engine import FeatureEngine
from app.features.store import CompletedPayment
from app.feedback import FeedbackStore
from app.kafka.consumer import NonRetryableError, Producer
from app.kafka.envelope import EVENT_TYPE_HEADER, TOPIC_RISK_EVENTS, build_envelope, encode_envelope
from app.schemas import CaseResolved, EventEnvelope, PaymentStatusChanged, ScoreRisk
from app.scoring import ScoringService
from app.telemetry import inject_headers

logger = logging.getLogger(__name__)


class RiskCommandHandler:
    """Consumes ``ScoreRisk`` from payguard.risk.commands and publishes ``RiskScored``."""

    def __init__(self, scoring: ScoringService, producer: Producer) -> None:
        self._scoring = scoring
        self._producer = producer

    async def __call__(self, envelope: EventEnvelope) -> str:
        if envelope.event_type != "ScoreRisk":
            raise NonRetryableError(f"unexpected event type '{envelope.event_type}' on the risk command topic")
        try:
            command = ScoreRisk.model_validate(envelope.payload)
        except ValidationError as exc:
            raise NonRetryableError(f"invalid ScoreRisk payload: {exc}") from exc

        result = await self._scoring.score(command, dry_run=False)
        outgoing = build_envelope(
            "RiskScored",
            result.model_dump(mode="json"),
            aggregate_id=result.payment_id,
            correlation_id=result.payment_id,
            causation_id=envelope.event_id,
        )
        await self._producer.send_and_wait(
            TOPIC_RISK_EVENTS,
            value=encode_envelope(outgoing),
            key=result.payment_id.encode("utf-8"),
            headers=[(EVENT_TYPE_HEADER, b"RiskScored"), *inject_headers()],
        )
        logger.info(
            "payment scored",
            extra={
                "paymentId": result.payment_id,
                "decision": result.decision.value,
                "score": result.score,
                "rulesTriggered": result.rules_triggered,
                "latencyMs": result.latency_ms,
            },
        )
        return "success"


class FeedbackHandler:
    """Consumes payment and case events to keep profiles fresh and to collect labels."""

    def __init__(self, engine: FeatureEngine, feedback: FeedbackStore) -> None:
        self._engine = engine
        self._feedback = feedback

    async def __call__(self, envelope: EventEnvelope) -> str:
        match envelope.event_type:
            case "PaymentStatusChanged":
                return await self._on_payment_status(envelope)
            case "CaseResolved":
                return await self._on_case_resolved(envelope)
            case _:
                return "skipped"  # e.g. CaseOpened: nothing to learn from it

    async def _on_payment_status(self, envelope: EventEnvelope) -> str:
        try:
            event = PaymentStatusChanged.model_validate(envelope.payload)
        except ValidationError as exc:
            raise NonRetryableError(f"invalid PaymentStatusChanged payload: {exc}") from exc
        if event.status != "COMPLETED":
            return "skipped"
        applied = await self._engine.record_completed(
            CompletedPayment(
                payment_id=event.payment_id,
                from_account_id=event.from_account_id,
                to_account_id=event.to_account_id,
                amount_minor=event.amount_minor,
                device_id=event.device_id or None,
                country=event.country or None,
                occurred_at_ms=to_epoch_ms(event.created_at),
            )
        )
        return "success" if applied else "duplicate"

    async def _on_case_resolved(self, envelope: EventEnvelope) -> str:
        try:
            event = CaseResolved.model_validate(envelope.payload)
        except ValidationError as exc:
            raise NonRetryableError(f"invalid CaseResolved payload: {exc}") from exc
        if await self._feedback.record_label(event):
            logger.info(
                "label recorded",
                extra={"paymentId": event.payment_id, "confirmedFraud": event.confirmed_fraud},
            )
            return "success"
        logger.warning("no feature snapshot for resolved case", extra={"paymentId": event.payment_id})
        return "skipped"
