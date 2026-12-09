"""Identifier helpers. New IDs are UUIDv7 (time-ordered) per the contracts."""

import os
import time
import uuid

_RAND_B_MASK = (1 << 62) - 1
_TIMESTAMP_MASK = (1 << 48) - 1


def uuid7() -> uuid.UUID:
    """Return an RFC 9562 UUIDv7 (``uuid.uuid7`` only exists from Python 3.14)."""
    native = getattr(uuid, "uuid7", None)
    if native is not None:
        return native()
    timestamp_ms = time.time_ns() // 1_000_000
    random_bits = int.from_bytes(os.urandom(10), "big")  # 80 random bits
    rand_a = random_bits >> 68  # 12 bits
    rand_b = random_bits & _RAND_B_MASK  # 62 bits
    value = (
        (timestamp_ms & _TIMESTAMP_MASK) << 80
        | 0x7 << 76  # version 7
        | rand_a << 64
        | 0b10 << 62  # RFC 4122 variant
        | rand_b
    )
    return uuid.UUID(int=value)


def new_event_id() -> str:
    return str(uuid7())
