import pytest

from app.decision import decide
from app.schemas import Decision, RuleAction, Thresholds

THRESHOLDS = Thresholds(review=0.30, decline=0.80)


@pytest.mark.parametrize(
    ("score", "actions", "expected"),
    [
        (0.05, [], Decision.APPROVE),
        (0.2999, [], Decision.APPROVE),
        (0.30, [], Decision.REVIEW),
        (0.79, [], Decision.REVIEW),
        (0.80, [], Decision.DECLINE),
        (0.99, [RuleAction.REVIEW], Decision.DECLINE),  # high score beats a REVIEW rule
        (0.01, [RuleAction.REVIEW], Decision.REVIEW),
        (0.01, [RuleAction.DECLINE], Decision.DECLINE),
        (0.50, [RuleAction.REVIEW, RuleAction.DECLINE], Decision.DECLINE),
    ],
)
def test_decision_policy(score: float, actions: list[RuleAction], expected: Decision) -> None:
    assert decide(score, actions, THRESHOLDS) is expected


def test_thresholds_are_configurable() -> None:
    strict = Thresholds(review=0.10, decline=0.50)
    assert decide(0.15, [], strict) is Decision.REVIEW
    assert decide(0.55, [], strict) is Decision.DECLINE
