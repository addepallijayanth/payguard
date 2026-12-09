"""Runtime rule management: Redis-backed, versioned, polled by every instance (~10 s)."""

import asyncio
import contextlib
import json
import logging
from typing import Final

from redis.asyncio import Redis
from redis.exceptions import RedisError, WatchError

from app.rules.engine import RuleSet, RuleValidationError, parse_rules_config
from app.schemas import RulesConfig

logger = logging.getLogger(__name__)

RULES_KEY: Final = "fraud:rules"
_MAX_UPDATE_ATTEMPTS: Final = 5


class RulesConflictError(RuntimeError):
    """Concurrent updates kept invalidating the optimistic transaction."""


def _stored_version(raw: str | None) -> int:
    if not raw:
        return 0
    try:
        return int(json.loads(raw).get("version", 0))
    except (ValueError, AttributeError, TypeError):
        return 0


class RulesManager:
    """Holds the active ``RuleSet``; the file provides defaults, Redis holds runtime edits."""

    def __init__(self, redis: Redis, default: RuleSet, poll_interval_seconds: float) -> None:
        self._redis = redis
        self._current = default
        self._poll_interval = poll_interval_seconds

    @property
    def current(self) -> RuleSet:
        return self._current

    async def refresh(self) -> bool:
        """Adopt the Redis copy if its version differs from the active one. Returns True on change."""
        raw = await self._redis.get(RULES_KEY)
        if not raw:
            return False
        try:
            ruleset = RuleSet(parse_rules_config(json.loads(raw)))
        except (ValueError, RuleValidationError) as exc:
            logger.error("ignoring invalid rules in Redis", extra={"error": str(exc)})
            return False
        if ruleset.version == self._current.version:
            return False
        self._current = ruleset
        logger.info("rules reloaded", extra={"rulesVersion": ruleset.version})
        return True

    async def update(self, config: RulesConfig) -> RuleSet:
        """Validate, assign the next version atomically (WATCH/MULTI) and publish to all instances."""
        RuleSet(config)  # validate before touching Redis; raises RuleValidationError
        for _ in range(_MAX_UPDATE_ATTEMPTS):
            async with self._redis.pipeline(transaction=True) as pipe:
                try:
                    await pipe.watch(RULES_KEY)
                    stored = await pipe.get(RULES_KEY)
                    version = max(_stored_version(stored), self._current.version) + 1
                    final = config.model_copy(update={"version": version})
                    pipe.multi()
                    pipe.set(RULES_KEY, final.model_dump_json())
                    await pipe.execute()
                except WatchError:
                    continue
            ruleset = RuleSet(final)
            self._current = ruleset
            logger.info("rules updated", extra={"rulesVersion": version})
            return ruleset
        raise RulesConflictError("rules were modified concurrently, retry the update")

    async def run_poller(self, stop: asyncio.Event) -> None:
        while not stop.is_set():
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=self._poll_interval)
            if stop.is_set():
                return
            try:
                await self.refresh()
            except RedisError as exc:
                logger.warning("rules poll failed", extra={"error": str(exc)})
