"""Decision policy (contracts section 9)."""

from collections.abc import Iterable

from app.schemas import Decision, RuleAction, Thresholds


def decide(score: float, rule_actions: Iterable[RuleAction], thresholds: Thresholds) -> Decision:
    """Rule DECLINE > score >= decline > rule REVIEW or score >= review > APPROVE."""
    actions = set(rule_actions)
    if RuleAction.DECLINE in actions or score >= thresholds.decline:
        return Decision.DECLINE
    if RuleAction.REVIEW in actions or score >= thresholds.review:
        return Decision.REVIEW
    return Decision.APPROVE
