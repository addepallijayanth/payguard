"""At-least-once consumption with idempotency, blocking retries and a dead-letter topic.

* Manual commits after the records of a partition batch were processed.
* Idempotency: ``fraud:processed:{group}:{eventId}`` (7-day TTL) is checked before and set
  (``SET NX``) after successful handling, so a crash mid-way leads to a safe re-run rather
  than a lost event. Handlers are written to be idempotent themselves.
* Retries: transient failures are retried 3 times with exponential back-off, blocking the
  partition to preserve per-key ordering; then the original record goes to ``<topic>.DLT``
  with Spring Kafka's ``kafka_dlt-*`` headers so the Java DLT admin can display and replay it.
* Poison messages (undecodable or schema-invalid) go to the DLT immediately.
"""

import asyncio
import logging
import socket
import traceback
from collections.abc import Awaitable, Callable, Sequence
from typing import Any, Final, Protocol

from aiokafka import AIOKafkaConsumer, TopicPartition
from aiokafka.errors import KafkaError
from opentelemetry.trace import SpanKind
from redis.asyncio import Redis

from app.kafka.envelope import DLT_SUFFIX, decode_envelope
from app.metrics import EVENTS_PROCESSED
from app.schemas import EventEnvelope
from app.telemetry import extract_context, tracer

logger = logging.getLogger(__name__)

PROCESSED_TTL_S: Final = 7 * 86_400
_TIMESTAMP_TYPES: Final = {0: b"CreateTime", 1: b"LogAppendTime"}


class NonRetryableError(Exception):
    """The record can never succeed (contract violation); dead-letter it without retrying."""


class KafkaRecord(Protocol):
    topic: str
    partition: int
    offset: int
    timestamp: int
    timestamp_type: int
    key: bytes | None
    value: bytes | None
    headers: Sequence[tuple[str, bytes]]


class Producer(Protocol):
    async def send_and_wait(
        self,
        topic: str,
        value: bytes | None = None,
        key: bytes | None = None,
        partition: int | None = None,
        timestamp_ms: int | None = None,
        headers: list[tuple[str, bytes]] | None = None,
    ) -> Any: ...


Handler = Callable[[EventEnvelope], Awaitable[str]]


def client_id(group_id: str) -> str:
    return f"{group_id}-{socket.gethostname()}"


class RecordProcessor:
    """Processes one record end to end; independent of the Kafka consumer for testability."""

    def __init__(
        self,
        *,
        group_id: str,
        redis: Redis,
        producer: Producer,
        handler: Handler,
        max_retries: int,
        backoff_seconds: float,
    ) -> None:
        self._group_id = group_id
        self._redis = redis
        self._producer = producer
        self._handler = handler
        self._max_retries = max_retries
        self._backoff = backoff_seconds

    async def process(self, record: KafkaRecord) -> str:
        attributes = {
            "messaging.system": "kafka",
            "messaging.destination.name": record.topic,
            "messaging.consumer.group.name": self._group_id,
            "messaging.kafka.offset": record.offset,
            "messaging.destination.partition.id": str(record.partition),
        }
        with tracer().start_as_current_span(
            f"process {record.topic}",
            context=extract_context(record.headers),
            kind=SpanKind.CONSUMER,
            attributes=attributes,
        ):
            try:
                envelope = decode_envelope(record.value)
            except ValueError as exc:
                await self.dead_letter(record, exc)
                outcome = "dlt"
            else:
                outcome = await self._process_envelope(record, envelope)
        EVENTS_PROCESSED.labels(topic=record.topic, outcome=outcome).inc()
        return outcome

    async def _process_envelope(self, record: KafkaRecord, envelope: EventEnvelope) -> str:
        key = f"fraud:processed:{self._group_id}:{envelope.event_id}"
        attempt = 0
        while True:
            try:
                if await self._redis.exists(key):
                    return "duplicate"
                outcome = await self._handler(envelope)
                await self._redis.set(key, outcome, nx=True, ex=PROCESSED_TTL_S)
                return outcome
            except NonRetryableError as exc:
                await self.dead_letter(record, exc)
                return "dlt"
            except Exception as exc:
                if attempt >= self._max_retries:
                    await self.dead_letter(record, exc)
                    return "dlt"
                delay = self._backoff * (2**attempt)
                attempt += 1
                logger.warning(
                    "event processing failed, retrying",
                    extra={"eventId": envelope.event_id, "attempt": attempt, "delaySeconds": delay, "error": str(exc)},
                )
                await asyncio.sleep(delay)

    async def dead_letter(self, record: KafkaRecord, exc: BaseException) -> None:
        logger.error(
            "publishing record to dead-letter topic",
            extra={"topic": record.topic, "partition": record.partition, "offset": record.offset, "error": str(exc)},
        )
        trace_text = "".join(traceback.format_exception(exc))[-4000:]
        headers = [(key, value) for key, value in (record.headers or ()) if not key.startswith("kafka_dlt-")]
        headers += [
            ("kafka_dlt-exception-fqcn", f"{type(exc).__module__}.{type(exc).__qualname__}".encode()),
            ("kafka_dlt-exception-message", str(exc)[:2000].encode()),
            ("kafka_dlt-exception-stacktrace", trace_text.encode()),
            ("kafka_dlt-original-topic", record.topic.encode()),
            ("kafka_dlt-original-partition", record.partition.to_bytes(4, "big", signed=True)),
            ("kafka_dlt-original-offset", record.offset.to_bytes(8, "big", signed=True)),
            ("kafka_dlt-original-timestamp", int(record.timestamp).to_bytes(8, "big", signed=True)),
            ("kafka_dlt-original-timestamp-type", _TIMESTAMP_TYPES.get(record.timestamp_type, b"CreateTime")),
            ("kafka_dlt-original-consumer-group", self._group_id.encode()),
        ]
        await self._producer.send_and_wait(
            record.topic + DLT_SUFFIX, value=record.value, key=record.key, headers=headers
        )


async def start_with_retry[T](
    factory: Callable[[], T], start: Callable[[T], Awaitable[None]], stop: asyncio.Event, what: str
) -> T | None:
    """Create and start a Kafka client, retrying with back-off until it works or ``stop`` is set."""
    delay = 1.0
    while not stop.is_set():
        client = factory()
        try:
            await start(client)
            logger.info("kafka client started", extra={"client": what})
            return client
        except KafkaError as exc:
            logger.warning("kafka unavailable, retrying", extra={"client": what, "error": str(exc)})
            stop_method = getattr(client, "stop", None)
            if stop_method is not None:
                try:
                    await stop_method()
                except KafkaError:
                    logger.debug("ignoring error while stopping a failed client", exc_info=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=delay)
        except TimeoutError:
            delay = min(delay * 2, 30.0)
    return None


class ResilientConsumer:
    def __init__(
        self,
        *,
        topics: Sequence[str],
        group_id: str,
        bootstrap_servers: str,
        processor: RecordProcessor,
    ) -> None:
        self._topics = tuple(topics)
        self._group_id = group_id
        self._bootstrap_servers = bootstrap_servers
        self._processor = processor
        self.status = "STARTING"

    def _create(self) -> AIOKafkaConsumer:
        return AIOKafkaConsumer(
            *self._topics,
            bootstrap_servers=self._bootstrap_servers,
            group_id=self._group_id,
            client_id=client_id(self._group_id),
            enable_auto_commit=False,
            auto_offset_reset="earliest",
            max_poll_records=200,
        )

    async def run(self, stop: asyncio.Event) -> None:
        consumer = await start_with_retry(self._create, AIOKafkaConsumer.start, stop, self._group_id)
        if consumer is None:
            return
        self.status = "UP"
        try:
            while not stop.is_set():
                try:
                    batches = await consumer.getmany(timeout_ms=1000, max_records=200)
                except KafkaError as exc:
                    logger.warning("poll failed", extra={"group": self._group_id, "error": str(exc)})
                    await asyncio.sleep(1.0)
                    continue
                if batches:
                    await asyncio.gather(
                        *(self._process_partition(consumer, tp, records) for tp, records in batches.items())
                    )
        finally:
            self.status = "DOWN"
            await consumer.stop()

    async def _process_partition(
        self, consumer: AIOKafkaConsumer, tp: TopicPartition, records: Sequence[KafkaRecord]
    ) -> None:
        last_done: int | None = None
        try:
            for record in records:
                await self._processor.process(record)
                last_done = record.offset
        except Exception:
            # Usually the DLT publish itself failed (broker down). Rewind so nothing is skipped.
            retry_from = records[0].offset if last_done is None else last_done + 1
            logger.exception("partition processing interrupted", extra={"partition": str(tp), "offset": retry_from})
            consumer.seek(tp, retry_from)
            await asyncio.sleep(1.0)
        finally:
            if last_done is not None:
                try:
                    await consumer.commit({tp: last_done + 1})
                except KafkaError as exc:  # e.g. partition revoked during a rebalance
                    logger.warning("offset commit failed", extra={"partition": str(tp), "error": str(exc)})
