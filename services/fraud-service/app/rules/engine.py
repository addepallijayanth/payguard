"""Compiled rule sets: validation on load/PUT and fast evaluation per payment."""

import logging
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import yaml
from pydantic import ValidationError

from app.features.definitions import FEATURE_NAMES, MINOR_UNITS_PER_MAJOR
from app.features.engine import FeatureVector
from app.features.store import PaymentAttempt
from app.rules.safe_eval import (
    CompiledExpression,
    ExpressionEvaluationError,
    UnsafeExpressionError,
    compile_expression,
)
from app.schemas import RuleAction, RulesConfig, Thresholds

logger = logging.getLogger(__name__)

RULE_CONTEXT_NAMES: Final[frozenset[str]] = frozenset(FEATURE_NAMES) | {
    "amount_major",
    "country",
    "channel",
    "merchant_category",
    "blocked_countries",
}

# A representative, non-zero context used to type-check expressions at validation time.
_SAMPLE_CONTEXT: Final[dict[str, Any]] = {
    **dict.fromkeys(FEATURE_NAMES, 1.0),
    "amount_major": 1000.0,
    "country": "IN",
    "channel": "WEB",
    "merchant_category": "5411",
    "blocked_countries": ("KP", "IR"),
}


class RuleValidationError(ValueError):
    """Raised when a rules configuration is invalid; carries per-field messages."""

    def __init__(self, errors: Sequence[tuple[str, str]]) -> None:
        self.errors = list(errors)
        super().__init__("; ".join(f"{field}: {message}" for field, message in self.errors))


@dataclass(frozen=True, slots=True)
class CompiledRule:
    id: str
    description: str
    action: RuleAction
    enabled: bool
    expression: CompiledExpression


@dataclass(frozen=True, slots=True)
class RuleHit:
    rule_id: str
    description: str
    action: RuleAction


def build_rule_context(
    features: FeatureVector, attempt: PaymentAttempt, blocked_countries: Sequence[str]
) -> dict[str, Any]:
    context: dict[str, Any] = features.as_dict()
    context["amount_major"] = attempt.amount_minor / MINOR_UNITS_PER_MAJOR
    context["country"] = attempt.country or ""
    context["channel"] = attempt.channel
    context["merchant_category"] = attempt.merchant_category or ""
    context["blocked_countries"] = tuple(blocked_countries)
    return context


def _compile_rule(index: int, definition: Any) -> CompiledRule:
    field = f"rules[{index}].when"
    try:
        expression = compile_expression(definition.when, RULE_CONTEXT_NAMES)
    except UnsafeExpressionError as exc:
        raise RuleValidationError([(field, str(exc))]) from exc
    try:
        expression.evaluate(_SAMPLE_CONTEXT)
    except ExpressionEvaluationError as exc:
        if not isinstance(exc.__cause__, ZeroDivisionError) and "division by zero" not in str(exc):
            raise RuleValidationError([(field, f"type error: {exc}")]) from exc
    return CompiledRule(
        id=definition.id,
        description=definition.description,
        action=definition.action,
        enabled=definition.enabled,
        expression=expression,
    )


class RuleSet:
    """An immutable, validated and compiled ``RulesConfig``."""

    def __init__(self, config: RulesConfig) -> None:
        errors: list[tuple[str, str]] = []
        compiled: list[CompiledRule] = []
        for index, definition in enumerate(config.rules):
            try:
                compiled.append(_compile_rule(index, definition))
            except RuleValidationError as exc:
                errors.extend(exc.errors)
        if errors:
            raise RuleValidationError(errors)
        self.config = config
        self._rules = tuple(compiled)
        self._blocked = tuple(config.blocked_countries)

    @property
    def version(self) -> int:
        return self.config.version

    @property
    def thresholds(self) -> Thresholds:
        return self.config.thresholds

    @property
    def blocked_countries(self) -> tuple[str, ...]:
        return self._blocked

    def evaluate(self, context: Mapping[str, Any]) -> list[RuleHit]:
        hits: list[RuleHit] = []
        for rule in self._rules:
            if not rule.enabled:
                continue
            try:
                triggered = rule.expression.evaluate(context)
            except ExpressionEvaluationError as exc:
                # Fail open for a single broken rule; the model and the other rules still apply.
                logger.warning("rule evaluation failed", extra={"rule": rule.id, "error": str(exc)})
                continue
            if triggered:
                hits.append(RuleHit(rule_id=rule.id, description=rule.description, action=rule.action))
        return hits


def parse_rules_config(data: Any) -> RulesConfig:
    """Validate raw data into ``RulesConfig``, translating pydantic errors to field messages."""
    try:
        return RulesConfig.model_validate(data)
    except ValidationError as exc:
        errors = [
            (".".join(str(part) for part in error["loc"]) or "body", error["msg"]) for error in exc.errors()
        ]
        raise RuleValidationError(errors) from exc


def load_rules_file(path: Path) -> RuleSet:
    with path.open(encoding="utf-8") as handle:
        data = yaml.safe_load(handle)
    return RuleSet(parse_rules_config(data))
