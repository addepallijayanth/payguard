"""Keycloak password-grant logins (client ``payguard-cli``), cached and refreshed before expiry."""

import asyncio
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Final

import httpx

REFRESH_MARGIN_S: Final = 60.0


class AuthError(RuntimeError):
    """A user could not obtain a token."""


@dataclass(frozen=True, slots=True)
class _Token:
    access_token: str
    expires_at: float
    refresh_token: str | None
    refresh_expires_at: float


class TokenManager:
    def __init__(
        self,
        http: httpx.AsyncClient,
        token_url: str,
        client_id: str,
        password_for: Callable[[str], str],
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._http = http
        self._token_url = token_url
        self._client_id = client_id
        self._password_for = password_for
        self._clock = clock
        self._tokens: dict[str, _Token] = {}
        self._locks: dict[str, asyncio.Lock] = {}

    async def token_for(self, username: str) -> str:
        """A valid access token; refreshes (or logs in again) when it expires within a minute."""
        lock = self._locks.setdefault(username, asyncio.Lock())
        async with lock:
            now = self._clock()
            token = self._tokens.get(username)
            if token is not None and token.expires_at - REFRESH_MARGIN_S > now:
                return token.access_token
            fresh: _Token | None = None
            if token is not None and token.refresh_token and token.refresh_expires_at - REFRESH_MARGIN_S > now:
                try:
                    fresh = await self._grant({"grant_type": "refresh_token", "refresh_token": token.refresh_token})
                except AuthError:
                    fresh = None  # refresh token revoked or expired: fall back to a full login
            if fresh is None:
                fresh = await self._grant(
                    {
                        "grant_type": "password",
                        "username": username,
                        "password": self._password_for(username),
                        "scope": "openid",
                    }
                )
            self._tokens[username] = fresh
            return fresh.access_token

    def invalidate(self, username: str) -> None:
        self._tokens.pop(username, None)

    async def _grant(self, form: dict[str, str]) -> _Token:
        try:
            response = await self._http.post(self._token_url, data={"client_id": self._client_id, **form})
        except httpx.HTTPError as exc:
            raise AuthError(f"token endpoint unreachable: {exc}") from exc
        if response.status_code != 200:
            raise AuthError(f"token request failed with HTTP {response.status_code}: {response.text[:200]}")
        body = response.json()
        now = self._clock()
        return _Token(
            access_token=body["access_token"],
            expires_at=now + float(body.get("expires_in", 300)),
            refresh_token=body.get("refresh_token"),
            refresh_expires_at=now + float(body.get("refresh_expires_in", 0)),
        )
