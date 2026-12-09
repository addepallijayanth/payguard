from typing import Any

import pytest

from app.config import Settings
from app.features.definitions import FEATURE_NAMES
from app.rules.engine import RuleSet, RuleValidationError, load_rules_file, parse_rules_config
from app.rules.manager import RULES_KEY, RulesManager
from app.schemas import RuleAction

DEFAULT_RULES = Settings().rules_file


def context(**overrides: Any) -> dict[str, Any]:
    values: dict[str, Any] = dict.fromkeys(FEATURE_NAMES, 0.0)
    values.update(
        amount_to_avg_ratio=1.0,
        device_account_count=1.0,
        amount_major=1250.5,
        country="IN",
        channel="WEB",
        merchant_category="5411",
        blocked_countries=("KP", "IR", "SY", "CU"),
    )
    values.update(overrides)
    return values


def config_with(rules: list[dict[str, Any]], **overrides: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "version": 1,
        "thresholds": {"review": 0.3, "decline": 0.8},
        "blockedCountries": ["KP"],
        "rules": rules,
    }
    data.update(overrides)
    return data


def rule(rule_id: str = "TEST_RULE", when: str = "velocity_1m > 5", action: str = "REVIEW") -> dict[str, Any]:
    return {"id": rule_id, "description": "test rule", "when": when, "action": action, "enabled": True}


def test_default_rules_file_matches_the_contract() -> None:
    ruleset = load_rules_file(DEFAULT_RULES)
    assert ruleset.version == 1
    assert (ruleset.thresholds.review, ruleset.thresholds.decline) == (0.30, 0.80)
    assert ruleset.blocked_countries == ("KP", "IR", "SY", "CU")
    actions = {r.id: r.action for r in ruleset.config.rules}
    assert actions == {
        "VELOCITY_BURST": RuleAction.REVIEW,
        "LARGE_AMOUNT_NEW_BENEFICIARY": RuleAction.REVIEW,
        "BLOCKED_COUNTRY": RuleAction.DECLINE,
        "IMPOSSIBLE_TRAVEL": RuleAction.DECLINE,
        "DEVICE_MULE_RING": RuleAction.REVIEW,
        "HIGH_VALUE": RuleAction.REVIEW,
    }


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({}, set()),
        ({"velocity_1m": 6.0}, {"VELOCITY_BURST"}),
        ({"velocity_1m": 5.0}, set()),
        ({"amount_to_avg_ratio": 11.0, "is_new_beneficiary": 1.0}, {"LARGE_AMOUNT_NEW_BENEFICIARY"}),
        ({"amount_to_avg_ratio": 11.0, "is_new_beneficiary": 0.0}, set()),
        ({"country": "KP"}, {"BLOCKED_COUNTRY"}),
        ({"country": ""}, set()),
        ({"impossible_travel": 1.0}, {"IMPOSSIBLE_TRAVEL"}),
        ({"device_account_count": 4.0}, {"DEVICE_MULE_RING"}),
        ({"amount_major": 500_000.01}, {"HIGH_VALUE"}),
        ({"velocity_1m": 7.0, "country": "IR"}, {"VELOCITY_BURST", "BLOCKED_COUNTRY"}),
    ],
)
def test_default_rules_trigger(overrides: dict[str, Any], expected: set[str]) -> None:
    hits = load_rules_file(DEFAULT_RULES).evaluate(context(**overrides))
    assert {hit.rule_id for hit in hits} == expected


def test_disabled_rules_do_not_fire() -> None:
    disabled = rule() | {"enabled": False}
    ruleset = RuleSet(parse_rules_config(config_with([disabled])))
    assert ruleset.evaluate(context(velocity_1m=50.0)) == []


@pytest.mark.parametrize(
    ("when", "message"),
    [
        ("velocity > 5", "unknown name"),
        ("country.upper() == 'KP'", "not allowed"),
        ("country > 5", "type error"),
        ("velocity_1m + 1", "boolean condition"),
    ],
)
def test_invalid_expressions_are_rejected_with_the_field(when: str, message: str) -> None:
    with pytest.raises(RuleValidationError) as caught:
        RuleSet(parse_rules_config(config_with([rule(), rule("BAD_RULE", when)])))
    assert caught.value.errors[0][0] == "rules[1].when"
    assert message in caught.value.errors[0][1]


def test_division_by_zero_in_the_sample_context_is_not_a_validation_error() -> None:
    ruleset = RuleSet(parse_rules_config(config_with([rule(when="amount_major / velocity_1m > 1000")])))
    assert ruleset.evaluate(context(velocity_1m=0.0)) == []  # fails open at runtime, logged


@pytest.mark.parametrize(
    "data",
    [
        config_with([rule(), rule()]),  # duplicate ids
        config_with([rule()], thresholds={"review": 0.8, "decline": 0.3}),
        config_with([rule()], blockedCountries=["KPX"]),
        config_with([rule(rule_id="lower_case")]),
        config_with([rule(action="ALLOW")]),
    ],
)
def test_structural_errors_are_rejected(data: dict[str, Any]) -> None:
    with pytest.raises(RuleValidationError):
        parse_rules_config(data)


def test_blocked_countries_are_normalised() -> None:
    config = parse_rules_config(config_with([rule()], blockedCountries=["kp", "IR", "KP"]))
    assert config.blocked_countries == ["KP", "IR"]


async def test_update_versions_persists_and_hot_reloads(redis: Any) -> None:
    default = load_rules_file(DEFAULT_RULES)
    first = RulesManager(redis, default, poll_interval_seconds=10)
    second = RulesManager(redis, default, poll_interval_seconds=10)

    updated = await first.update(parse_rules_config(config_with([rule(when="velocity_1m > 3")])))
    assert updated.version == 2
    assert await redis.get(RULES_KEY) is not None

    assert await second.refresh() is True
    assert second.current.version == 2
    assert [r.when for r in second.current.config.rules] == ["velocity_1m > 3"]
    assert await second.refresh() is False  # unchanged version: no reload

    again = await second.update(second.current.config)
    assert again.version == 3


async def test_invalid_update_leaves_active_rules_untouched(redis: Any) -> None:
    manager = RulesManager(redis, load_rules_file(DEFAULT_RULES), poll_interval_seconds=10)
    bad = parse_rules_config(config_with([rule(when="country > 1")]))
    with pytest.raises(RuleValidationError):
        await manager.update(bad)
    assert manager.current.version == 1
    assert await redis.get(RULES_KEY) is None


async def test_invalid_rules_in_redis_are_ignored(redis: Any) -> None:
    manager = RulesManager(redis, load_rules_file(DEFAULT_RULES), poll_interval_seconds=10)
    await redis.set(RULES_KEY, '{"version": 9, "thresholds": {"review": 0.9, "decline": 0.1}, "rules": []}')
    assert await manager.refresh() is False
    assert manager.current.version == 1
