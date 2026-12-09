"""Gateway client: bearer auth and idempotent payment creation with retries."""

import asyncio
import random
import time
import uuid
from typing import Any, Final

import httpx

from simulator.auth import AuthError, TokenManager
from simulator.scenarios import PlannedPayment
from simulator.stats import Stats

MAX_BACKOFF_S: Final = 5.0
MAX_RETRY_AFTER_S: Final = 10.0


def is_retryable(status: int) -> bool:
    """429 (rate limited), 409 (same key still in flight) and 5xx are retried with the same key."""
    return status in (409, 429) or status >= 500


def retry_after_seconds(response: httpx.Response | None) -> float | None:
    if response is None:
        return None
    value = response.headers.get("Retry-After", "")
    try:
        return min(max(float(value), 0.0), MAX_RETRY_AFTER_S)
    except ValueError:
        return None


class ApiClient:
    def __init__(
        self, http: httpx.AsyncClient, base_url: str, tokens: TokenManager, stats: Stats, max_retries: int
    ) -> None:
        self._http = http
        self._base_url = base_url.rstrip("/")
        self._tokens = tokens
        self._stats = stats
        self._max_retries = max_retries
        self._jitter = random.Random()  # independent of the seeded traffic plan

    async def get_json(self, username: str, path: str) -> Any:
        for attempt in range(2):
            token = await self._tokens.token_for(username)
            response = await self._http.get(self._base_url + path, headers={"Authorization": f"Bearer {token}"})
            if response.status_code == 401 and attempt == 0:
                self._tokens.invalidate(username)
                continue
            response.raise_for_status()
            return response.json()
        raise AuthError("the API rejected a freshly issued token (HTTP 401)")

    def _backoff(self, attempt: int, response: httpx.Response | None) -> float:
        hinted = retry_after_seconds(response)
        if hinted is not None:
            return hinted
        return min(MAX_BACKOFF_S, 0.25 * 2 ** (attempt - 1)) * self._jitter.uniform(0.5, 1.5)

    async def create_payment(self, payment: PlannedPayment) -> int | None:
        """``POST /api/payments``. Every retry reuses the same ``Idempotency-Key``, so a payment that
        was accepted but whose response was lost is replayed by the server, never duplicated."""
        stats = self._stats
        stats.sent += 1
        stats.scenarios[payment.scenario] += 1
        key = uuid.uuid4().hex  # 32 chars of [0-9a-f], within the contract's 8-64 [A-Za-z0-9_-]
        body = payment.request_body()
        reauthenticated = False
        attempt = 0
        while True:
            try:
                token = await self._tokens.token_for(payment.username)
            except AuthError:
                stats.record_error("AuthError")
                stats.failed += 1
                return None
            headers = {
                "Authorization": f"Bearer {token}",
                "Idempotency-Key": key,
                "X-Correlation-Id": str(uuid.uuid4()),
            }
            response: httpx.Response | None = None
            started = time.perf_counter()
            try:
                response = await self._http.post(f"{self._base_url}/api/payments", json=body, headers=headers)
            except httpx.TransportError as exc:
                stats.record_error(type(exc).__name__)
            else:
                replayed = response.headers.get("Idempotency-Replayed", "").lower() == "true"
                stats.record_response(response.status_code, time.perf_counter() - started, replayed=replayed)
                status = response.status_code
                if status == 401 and not reauthenticated:
                    reauthenticated = True
                    self._tokens.invalidate(payment.username)
                    continue
                if not is_retryable(status):
                    if 200 <= status < 300:
                        stats.accepted += 1
                    else:
                        stats.failed += 1
                    return status
            if attempt >= self._max_retries:
                stats.failed += 1
                return response.status_code if response is not None else None
            attempt += 1
            stats.retries += 1
            await asyncio.sleep(self._backoff(attempt, response))
