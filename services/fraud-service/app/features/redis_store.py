"""Redis/Valkey feature store: one pipelined read and one MULTI write per scored payment.

Key layout (all prefixed ``fraud:``)::

    v:{account}              ZSET   member "{paymentId}|{amountMinor}", score = epoch ms (24 h window)
    acct:{account}:dev       SET    devices used in attempts           (device/IP graph)
    acct:{account}:ip        SET    IPs used in attempts               (device/IP graph)
    dev:{device}:acct        SET    accounts seen on a device          (mule-ring signal)
    ip:{ip}:acct             SET    accounts seen on an IP
    acct:{account}:last      HASH   country, ts                        (last known location)
    acct:{account}:risk      STRING latest risk score                  (network graph colouring)
    acct:{account}:profile   HASH   count, amount_minor                (completed payments)
    acct:{account}:hours     HASH   "0".."23" -> completed count       (hour histogram)
    acct:{account}:benef     SET    beneficiaries of completed payments
    acct:{account}:kdev      SET    devices of completed payments
    acct:{account}:kctry     SET    countries of completed payments
    completed:{paymentId}    STRING marker making profile updates idempotent
"""

from typing import Final

from redis.asyncio import Redis

from app.features.definitions import WINDOW_1H_MS, WINDOW_1M_MS, WINDOW_24H_MS
from app.features.store import AccountState, CompletedPayment, PaymentAttempt

_DAY_S: Final = 86_400
VELOCITY_TTL_MS: Final = WINDOW_24H_MS + 3_600_000
GRAPH_TTL_S: Final = 90 * _DAY_S
LAST_LOCATION_TTL_MS: Final = WINDOW_24H_MS
RISK_TTL_S: Final = 30 * _DAY_S
PROFILE_TTL_S: Final = 400 * _DAY_S
COMPLETED_MARKER_TTL_S: Final = 7 * _DAY_S


def _account_key(account_id: str, suffix: str) -> str:
    return f"fraud:acct:{account_id}:{suffix}"


def _velocity_key(account_id: str) -> str:
    return f"fraud:v:{account_id}"


def _device_key(device_id: str) -> str:
    return f"fraud:dev:{device_id}:acct"


def _ip_key(ip_address: str) -> str:
    return f"fraud:ip:{ip_address}:acct"


def _member(attempt: PaymentAttempt) -> str:
    return f"{attempt.payment_id}|{attempt.amount_minor}"


def _amount_of(member: str) -> int:
    return int(member.rsplit("|", 1)[1])


def _as_int(value: str | int | None) -> int:
    return int(value) if value not in (None, "") else 0


class RedisFeatureStore:
    """Requires a client created with ``decode_responses=True``."""

    def __init__(self, redis: Redis) -> None:
        self._redis = redis

    async def load_state(self, attempt: PaymentAttempt) -> AccountState:
        account = attempt.from_account_id
        now = attempt.occurred_at_ms
        velocity = _velocity_key(account)
        device = attempt.device_id
        country = attempt.country
        async with self._redis.pipeline(transaction=False) as pipe:
            pipe.zcount(velocity, f"({now - WINDOW_1M_MS}", now)
            pipe.zcount(velocity, f"({now - WINDOW_1H_MS}", now)
            pipe.zcount(velocity, f"({now - WINDOW_24H_MS}", now)
            pipe.zrangebyscore(velocity, f"({now - WINDOW_1H_MS}", now)
            pipe.zscore(velocity, _member(attempt))
            pipe.hmget(_account_key(account, "profile"), ["count", "amount_minor"])
            pipe.sismember(_account_key(account, "benef"), attempt.to_account_id)
            pipe.hmget(_account_key(account, "last"), ["country", "ts"])
            pipe.hget(_account_key(account, "hours"), str(attempt.hour_utc))
            if device:
                pipe.sismember(_account_key(account, "kdev"), device)
                pipe.scard(_device_key(device))
                pipe.sismember(_device_key(device), account)
            if country:
                pipe.sismember(_account_key(account, "kctry"), country)
            results = await pipe.execute()

        (count_1m, count_1h, count_24h, members_1h, own_score, profile, benef, last, hour_count) = results[:9]
        rest = results[9:]
        device_known = False
        device_account_count = 0
        if device:
            device_known = bool(rest[0])
            device_account_count = int(rest[1]) + (0 if rest[2] else 1)
            rest = rest[3:]
        country_known = bool(rest[0]) if country else False
        last_country, last_ts = last
        return AccountState(
            already_recorded=own_score is not None,
            attempts_1m=int(count_1m),
            attempts_1h=int(count_1h),
            attempts_24h=int(count_24h),
            amount_sum_1h_minor=sum(_amount_of(member) for member in members_1h),
            completed_count=_as_int(profile[0]),
            completed_amount_minor=_as_int(profile[1]),
            beneficiary_known=bool(benef),
            device_known=device_known,
            country_known=country_known,
            last_country=last_country or None,
            last_country_at_ms=int(last_ts) if last_ts else None,
            hour_count=_as_int(hour_count),
            device_account_count=device_account_count,
        )

    async def record_attempt(self, attempt: PaymentAttempt, score: float | None = None) -> None:
        account = attempt.from_account_id
        now = attempt.occurred_at_ms
        velocity = _velocity_key(account)
        async with self._redis.pipeline(transaction=True) as pipe:
            pipe.zadd(velocity, {_member(attempt): now})
            pipe.zremrangebyscore(velocity, "-inf", now - WINDOW_24H_MS)
            pipe.pexpire(velocity, VELOCITY_TTL_MS)
            if attempt.device_id:
                for key, member in (
                    (_account_key(account, "dev"), attempt.device_id),
                    (_device_key(attempt.device_id), account),
                ):
                    pipe.sadd(key, member)
                    pipe.expire(key, GRAPH_TTL_S)
            if attempt.ip_address:
                for key, member in (
                    (_account_key(account, "ip"), attempt.ip_address),
                    (_ip_key(attempt.ip_address), account),
                ):
                    pipe.sadd(key, member)
                    pipe.expire(key, GRAPH_TTL_S)
            if attempt.country:
                last = _account_key(account, "last")
                pipe.hset(last, mapping={"country": attempt.country, "ts": now})
                pipe.pexpire(last, LAST_LOCATION_TTL_MS)
            if score is not None:
                pipe.set(_account_key(account, "risk"), f"{score:.6f}", ex=RISK_TTL_S)
            await pipe.execute()

    async def record_completed(self, payment: CompletedPayment) -> bool:
        claimed = await self._redis.set(
            f"fraud:completed:{payment.payment_id}", "1", nx=True, ex=COMPLETED_MARKER_TTL_S
        )
        if not claimed:
            return False
        account = payment.from_account_id
        profile = _account_key(account, "profile")
        hours = _account_key(account, "hours")
        beneficiaries = _account_key(account, "benef")
        touched = [profile, hours, beneficiaries]
        async with self._redis.pipeline(transaction=True) as pipe:
            pipe.hincrby(profile, "count", 1)
            pipe.hincrby(profile, "amount_minor", payment.amount_minor)
            pipe.hincrby(hours, str(payment.hour_utc), 1)
            pipe.sadd(beneficiaries, payment.to_account_id)
            if payment.device_id:
                known_devices = _account_key(account, "kdev")
                pipe.sadd(known_devices, payment.device_id)
                touched.append(known_devices)
            if payment.country:
                known_countries = _account_key(account, "kctry")
                pipe.sadd(known_countries, payment.country)
                touched.append(known_countries)
            for key in touched:
                pipe.expire(key, PROFILE_TTL_S)
            await pipe.execute()
        return True

    async def devices_of(self, account_id: str) -> set[str]:
        return set(await self._redis.smembers(_account_key(account_id, "dev")))

    async def ips_of(self, account_id: str) -> set[str]:
        return set(await self._redis.smembers(_account_key(account_id, "ip")))

    async def accounts_on_device(self, device_id: str) -> set[str]:
        return set(await self._redis.smembers(_device_key(device_id)))

    async def accounts_on_ip(self, ip_address: str) -> set[str]:
        return set(await self._redis.smembers(_ip_key(ip_address)))

    async def last_scores(self, account_ids: list[str]) -> dict[str, float]:
        if not account_ids:
            return {}
        async with self._redis.pipeline(transaction=False) as pipe:
            for account in account_ids:
                pipe.get(_account_key(account, "risk"))
            values = await pipe.execute()
        return {
            account: float(value) for account, value in zip(account_ids, values, strict=True) if value is not None
        }
