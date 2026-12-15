import httpx
import pytest

from simulator.auth import TokenManager
from simulator.client import ApiClient, is_retryable
from simulator.config import demo_password, parse_args
from simulator.ratelimit import TokenBucket
from simulator.scenarios import PlannedPayment
from simulator.stats import Stats, percentile


class FakeClock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now

    async def sleep(self, seconds: float) -> None:
        self.now += seconds


async def test_token_bucket_paces_to_the_target_rate() -> None:
    clock = FakeClock()
    bucket = TokenBucket(10.0, clock=clock, sleep=clock.sleep)
    for _ in range(21):
        await bucket.acquire()
    assert clock.now == pytest.approx(2.0)


def test_percentiles_use_nearest_rank() -> None:
    values = sorted(float(value) for value in range(1, 101))
    assert percentile(values, 50) == 50.0
    assert percentile(values, 95) == 95.0
    assert percentile(values, 99) == 99.0
    assert percentile([], 50) is None


def test_cli_flags_used_by_compose() -> None:
    config = parse_args(
        ["--base-url", "http://api-gateway:8080", "--keycloak-url", "http://keycloak:8080", "--tps", "5",
         "--duration", "120", "--scenario", "card_testing", "--fraud-rate", "0.1"]
    )  # fmt: skip
    assert config.token_url == "http://keycloak:8080/realms/payguard/protocol/openid-connect/token"
    assert (config.tps, config.duration, config.scenario, config.fraud_rate) == (5.0, 120.0, "card_testing", 0.1)
    assert len(config.users) == 30
    assert config.users[0] == "rohan-k"
    assert parse_args(["--users", "sanidhya-s, ajit-m"]).users == ("sanidhya-s", "ajit-m")


def test_demo_password_convention() -> None:
    assert demo_password("rohan-k") == "Rohan123!"
    assert demo_password("sanidhya-s") == "Sanidhya123!"
    assert demo_password("abhishek-y") == "Abhishek123!"


@pytest.mark.parametrize(("status", "expected"), [(202, False), (400, False), (409, True), (429, True), (503, True)])
def test_retryable_statuses(status: int, expected: bool) -> None:
    assert is_retryable(status) is expected


async def test_retries_reuse_the_idempotency_key() -> None:
    keys: list[str] = []
    responses = iter([503, 429, 202])

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "t", "expires_in": 900, "refresh_token": "r"})
        keys.append(request.headers["Idempotency-Key"])
        status = next(responses)
        headers = {"Retry-After": "0"} if status != 202 else {"Idempotency-Replayed": "true"}
        return httpx.Response(status, headers=headers, json={})

    stats = Stats()
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        tokens = TokenManager(
            http, "http://kc/realms/payguard/protocol/openid-connect/token", "payguard-cli", lambda _user: "pw"
        )
        client = ApiClient(http, "http://gateway", tokens, stats, max_retries=3)
        payment = PlannedPayment(
            username="rohan-k", from_account_id="a", to_account_id="b", amount="10.00", currency="INR", channel="WEB",
            device_id="d", ip_address="49.36.0.1", country="IN", description="Groceries", scenario="normal",
        )  # fmt: skip
        assert await client.create_payment(payment) == 202

    assert len(keys) == 3
    assert len(set(keys)) == 1
    assert (stats.sent, stats.accepted, stats.retries, stats.replays) == (1, 1, 2, 1)
