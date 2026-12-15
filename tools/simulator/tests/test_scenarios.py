import random
import re
from collections import Counter

import pytest

from simulator.directory import (
    MAIN_CUSTOMERS,
    SEED_MERCHANTS,
    SIMULATOR_CUSTOMERS,
    Directory,
    parse_accounts,
    seed_accounts,
)
from simulator.scenarios import BLOCKED_COUNTRIES, FRAUD_SCENARIOS, ScenarioPlanner, money

USERS = [*SIMULATOR_CUSTOMERS, *MAIN_CUSTOMERS]
MERCHANT_MCC = {merchant.id: merchant.merchant_category for merchant in SEED_MERCHANTS}


def directory() -> Directory:
    return Directory(customers={user: seed_accounts(user) for user in USERS}, merchants=SEED_MERCHANTS)


def planner(seed: int = 7, **kwargs: object) -> ScenarioPlanner:
    return ScenarioPlanner(directory(), random.Random(seed), **kwargs)  # type: ignore[arg-type]


def test_seed_accounts_follow_the_contract() -> None:
    # PG-000-01-IN / PG-000-01-US
    assert [(account.id, account.currency) for account in seed_accounts("sanidhya-s")] == [
        ("a1000000-0000-4000-8000-000000000001", "INR"),
        ("a1000000-0000-4000-8000-000000000101", "USD"),
    ]
    # PG-000-07-IN, an INR-only simulator customer
    assert [account.id for account in seed_accounts("ananya-i")] == ["a1000000-0000-4000-8000-000000000007"]
    # PG-000-35-IN, the last simulator customer
    assert seed_accounts("bhavana-r")[0].id == "a1000000-0000-4000-8000-000000000035"
    assert seed_accounts("nobody") == ()
    assert len(SIMULATOR_CUSTOMERS) == 30
    assert len(set(MAIN_CUSTOMERS) | set(SIMULATOR_CUSTOMERS)) == 35


def test_seed_merchants_follow_the_contract() -> None:
    by_id = {merchant.id: merchant for merchant in SEED_MERCHANTS}
    assert len({merchant.owner for merchant in SEED_MERCHANTS}) == 15
    assert by_id["b1000000-0000-4000-8000-000000000001"].merchant_category == "5411"  # PGM-000-01-IN
    assert by_id["b1000000-0000-4000-8000-000000000115"].currency == "USD"  # PGM-000-15-US
    assert {merchant.merchant_category for merchant in SEED_MERCHANTS} >= {"5815", "7995", "6051", "5944"}


def test_parse_accounts_accepts_lists_and_pages() -> None:
    item = {"id": "x", "ownerId": "sanidhya-s", "currency": "INR", "status": "ACTIVE", "availableMinor": 500}
    frozen = item | {"id": "y", "status": "FROZEN"}
    assert [account.id for account in parse_accounts([item, frozen], "sanidhya-s")] == ["x"]
    assert parse_accounts({"content": [item]}, "sanidhya-s")[0].available_minor == 500


def test_same_seed_gives_the_same_traffic() -> None:
    first, second = planner(seed=42), planner(seed=42)
    assert [first.next_batch() for _ in range(200)] == [second.next_batch() for _ in range(200)]


def test_request_body_matches_create_payment_request() -> None:
    [payment] = planner().plan("normal")
    body = payment.request_body()
    assert set(body) == {
        "fromAccountId", "toAccountId", "amount", "currency", "description", "channel", "deviceId", "ipAddress", "country",
    }  # fmt: skip
    assert re.fullmatch(r"\d+\.\d{2}", body["amount"])
    assert body["channel"] in {"WEB", "MOBILE", "API", "CARD"}
    assert body["fromAccountId"] != body["toAccountId"]
    assert body["country"] == "IN"


def test_payments_never_cross_currencies() -> None:
    plan = planner(seed=3)
    for _ in range(500):
        for payment in plan.next_batch():
            payee_currency = next(
                (m.currency for m in SEED_MERCHANTS if m.id == payment.to_account_id), "INR"
            )
            assert payment.currency == payee_currency


def test_card_testing_is_a_fast_burst_of_tiny_payments() -> None:
    burst = planner().plan("card_testing")
    assert 6 <= len(burst) <= 12
    assert len({payment.device_id for payment in burst}) == 1
    assert burst[0].device_id.startswith("ct-")
    assert all(float(payment.amount) < 50 for payment in burst)
    assert burst[-1].delay_s < 60  # all inside the velocity_1m window
    assert {MERCHANT_MCC[payment.to_account_id] for payment in burst} <= {"5815", "4899"}


def test_mule_ring_shares_one_device_across_four_or_more_accounts() -> None:
    ring = planner().plan("mule_ring")
    assert len({payment.username for payment in ring}) >= 4
    assert len({payment.device_id for payment in ring}) == 1
    assert len({payment.to_account_id for payment in ring}) == 1
    assert ring[0].to_account_id not in {payment.from_account_id for payment in ring}


def test_impossible_travel_changes_country_within_the_hour() -> None:
    home, away = planner().plan("impossible_travel")
    assert home.country == "IN"
    assert away.country != "IN"
    assert away.username == home.username
    assert away.device_id != home.device_id
    assert away.delay_s < 3600


def test_structuring_uses_repeated_round_amounts() -> None:
    plan = planner().plan("structuring")
    assert len(plan) >= 3
    assert len({payment.amount for payment in plan}) == 1
    assert float(plan[0].amount) % 1000 == 0


def test_blocked_country_scenario() -> None:
    [payment] = planner().plan("blocked_country")
    assert payment.country in BLOCKED_COUNTRIES


def test_mixed_mode_hits_the_requested_fraud_rate() -> None:
    plan = planner(seed=11, fraud_rate=0.03)
    counts: Counter[str] = Counter()
    for _ in range(20_000):
        for payment in plan.next_batch():
            counts[payment.scenario] += 1
    fraud_share = sum(counts[name] for name in FRAUD_SCENARIOS) / sum(counts.values())
    assert 0.015 < fraud_share < 0.05
    assert counts["normal"] > 0


def test_every_single_scenario_mode_works() -> None:
    for scenario in ("normal", *FRAUD_SCENARIOS):
        batch = planner(scenario=scenario).next_batch()
        assert batch
        assert all(payment.scenario in {scenario, "normal"} for payment in batch)


def test_money_formatting() -> None:
    assert money(1250.5) == "1250.50"
    assert money(0.005) == "0.01"
    assert money(49000) == "49000.00"


def test_unknown_scenario_is_rejected() -> None:
    with pytest.raises(ValueError, match="unknown scenario"):
        planner(scenario="bogus")
