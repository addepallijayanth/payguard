"""Event envelope helpers plus topic and consumer-group names (contracts section 7)."""

import json
from collections.abc import Iterable
from typing import Any, Final

from app.clock import format_instant, utc_now
from app.ids import new_event_id
from app.schemas import EventEnvelope

SOURCE: Final = "fraud-service"
EVENT_VERSION: Final = 1
EVENT_TYPE_HEADER: Final = "eventType"
DLT_SUFFIX: Final = ".DLT"

TOPIC_RISK_COMMANDS: Final = "payguard.risk.commands"
TOPIC_RISK_EVENTS: Final = "payguard.risk.events"
TOPIC_PAYMENT_EVENTS: Final = "payguard.payment.events"
TOPIC_CASE_EVENTS: Final = "payguard.case.events"

GROUP_SCORING: Final = "fraud-service"
GROUP_FEEDBACK: Final = "fraud-service-feedback"


def build_envelope(
    event_type: str,
    payload: dict[str, Any],
    *,
    aggregate_id: str,
    correlation_id: str,
    causation_id: str | None,
) -> dict[str, Any]:
    return {
        "eventId": new_event_id(),
        "eventType": event_type,
        "eventVersion": EVENT_VERSION,
        "occurredAt": format_instant(utc_now()),
        "source": SOURCE,
        "correlationId": correlation_id,
        "causationId": causation_id,
        "aggregateId": aggregate_id,
        "payload": payload,
    }


def encode_envelope(envelope: dict[str, Any]) -> bytes:
    return json.dumps(envelope, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def decode_envelope(value: bytes | None) -> EventEnvelope:
    """Parse a record value; raises ``ValueError`` (incl. pydantic ``ValidationError``) if invalid."""
    if not value:
        raise ValueError("record has no value")
    return EventEnvelope.model_validate_json(value)


def header_value(headers: Iterable[tuple[str, bytes | None]] | None, name: str) -> str | None:
    for key, value in headers or ():
        if key == name and value is not None:
            return value.decode("utf-8", errors="replace")
    return None
