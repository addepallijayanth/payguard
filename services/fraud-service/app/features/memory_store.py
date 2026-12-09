"""In-memory feature store with the same semantics as ``RedisFeatureStore``.

Used by the training-data generator (millions of events, no network) and by unit tests.
TTL-based housekeeping in Redis is longer than every feature window, so it is not emulated.
"""

from bisect import bisect_right, insort
from collections import defaultdict

from app.features.definitions import WINDOW_1H_MS, WINDOW_1M_MS, WINDOW_24H_MS
from app.features.store import AccountState, CompletedPayment, PaymentAttempt


def _member(attempt: PaymentAttempt) -> str:
    return f"{attempt.payment_id}|{attempt.amount_minor}"


def _timestamp(entry: tuple[int, str]) -> int:
    return entry[0]


class _VelocityWindow:
    """Sorted (timestamp, member) entries emulating a Redis sorted set scored by time."""

    __slots__ = ("_amounts", "_scores", "_timeline")

    def __init__(self) -> None:
        self._timeline: list[tuple[int, str]] = []
        self._scores: dict[str, int] = {}
        self._amounts: dict[str, int] = {}

    def add(self, member: str, timestamp_ms: int, amount_minor: int) -> None:
        previous = self._scores.get(member)
        if previous is not None:
            self._timeline.remove((previous, member))
        insort(self._timeline, (timestamp_ms, member))
        self._scores[member] = timestamp_ms
        self._amounts[member] = amount_minor

    def trim(self, cutoff_ms: int) -> None:
        """Drop entries with timestamp <= cutoff (ZREMRANGEBYSCORE -inf cutoff)."""
        index = bisect_right(self._timeline, cutoff_ms, key=_timestamp)
        for _, member in self._timeline[:index]:
            del self._scores[member]
            del self._amounts[member]
        del self._timeline[:index]

    def _bounds(self, low_exclusive: int, high_inclusive: int) -> tuple[int, int]:
        return (
            bisect_right(self._timeline, low_exclusive, key=_timestamp),
            bisect_right(self._timeline, high_inclusive, key=_timestamp),
        )

    def count(self, low_exclusive: int, high_inclusive: int) -> int:
        start, end = self._bounds(low_exclusive, high_inclusive)
        return end - start

    def amount_sum(self, low_exclusive: int, high_inclusive: int) -> int:
        start, end = self._bounds(low_exclusive, high_inclusive)
        return sum(self._amounts[member] for _, member in self._timeline[start:end])

    def __contains__(self, member: object) -> bool:
        return member in self._scores


class InMemoryFeatureStore:
    def __init__(self) -> None:
        self._velocity: dict[str, _VelocityWindow] = {}
        self._account_devices: defaultdict[str, set[str]] = defaultdict(set)
        self._account_ips: defaultdict[str, set[str]] = defaultdict(set)
        self._device_accounts: defaultdict[str, set[str]] = defaultdict(set)
        self._ip_accounts: defaultdict[str, set[str]] = defaultdict(set)
        self._last_location: dict[str, tuple[str, int]] = {}
        self._last_score: dict[str, float] = {}
        self._profile: dict[str, tuple[int, int]] = {}
        self._hours: defaultdict[str, list[int]] = defaultdict(lambda: [0] * 24)
        self._beneficiaries: defaultdict[str, set[str]] = defaultdict(set)
        self._known_devices: defaultdict[str, set[str]] = defaultdict(set)
        self._known_countries: defaultdict[str, set[str]] = defaultdict(set)
        self._completed: set[str] = set()

    async def load_state(self, attempt: PaymentAttempt) -> AccountState:
        account = attempt.from_account_id
        now = attempt.occurred_at_ms
        window = self._velocity.get(account) or _VelocityWindow()
        count, amount = self._profile.get(account, (0, 0))
        hours = self._hours.get(account)
        last = self._last_location.get(account)
        device = attempt.device_id
        if device:
            device_accounts = self._device_accounts.get(device, set())
            device_account_count = len(device_accounts) + (0 if account in device_accounts else 1)
        else:
            device_account_count = 0
        return AccountState(
            already_recorded=_member(attempt) in window,
            attempts_1m=window.count(now - WINDOW_1M_MS, now),
            attempts_1h=window.count(now - WINDOW_1H_MS, now),
            attempts_24h=window.count(now - WINDOW_24H_MS, now),
            amount_sum_1h_minor=window.amount_sum(now - WINDOW_1H_MS, now),
            completed_count=count,
            completed_amount_minor=amount,
            beneficiary_known=attempt.to_account_id in self._beneficiaries.get(account, ()),
            device_known=bool(device) and device in self._known_devices.get(account, ()),
            country_known=bool(attempt.country) and attempt.country in self._known_countries.get(account, ()),
            last_country=last[0] if last else None,
            last_country_at_ms=last[1] if last else None,
            hour_count=hours[attempt.hour_utc] if hours else 0,
            device_account_count=device_account_count,
        )

    async def record_attempt(self, attempt: PaymentAttempt, score: float | None = None) -> None:
        account = attempt.from_account_id
        window = self._velocity.setdefault(account, _VelocityWindow())
        window.add(_member(attempt), attempt.occurred_at_ms, attempt.amount_minor)
        window.trim(attempt.occurred_at_ms - WINDOW_24H_MS)
        if attempt.device_id:
            self._account_devices[account].add(attempt.device_id)
            self._device_accounts[attempt.device_id].add(account)
        if attempt.ip_address:
            self._account_ips[account].add(attempt.ip_address)
            self._ip_accounts[attempt.ip_address].add(account)
        if attempt.country:
            self._last_location[account] = (attempt.country, attempt.occurred_at_ms)
        if score is not None:
            self._last_score[account] = score

    async def record_completed(self, payment: CompletedPayment) -> bool:
        if payment.payment_id in self._completed:
            return False
        self._completed.add(payment.payment_id)
        account = payment.from_account_id
        count, amount = self._profile.get(account, (0, 0))
        self._profile[account] = (count + 1, amount + payment.amount_minor)
        self._hours[account][payment.hour_utc] += 1
        self._beneficiaries[account].add(payment.to_account_id)
        if payment.device_id:
            self._known_devices[account].add(payment.device_id)
        if payment.country:
            self._known_countries[account].add(payment.country)
        return True

    async def devices_of(self, account_id: str) -> set[str]:
        return set(self._account_devices.get(account_id, ()))

    async def ips_of(self, account_id: str) -> set[str]:
        return set(self._account_ips.get(account_id, ()))

    async def accounts_on_device(self, device_id: str) -> set[str]:
        return set(self._device_accounts.get(device_id, ()))

    async def accounts_on_ip(self, ip_address: str) -> set[str]:
        return set(self._ip_accounts.get(ip_address, ()))

    async def last_scores(self, account_ids: list[str]) -> dict[str, float]:
        return {account: self._last_score[account] for account in account_ids if account in self._last_score}
