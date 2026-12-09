"""Lifecycle of the Kafka producer and the two consumer groups."""

import asyncio
import logging
from typing import Literal

from aiokafka import AIOKafkaProducer
from redis.asyncio import Redis

from app.config import Settings
from app.features.engine import FeatureEngine
from app.feedback import FeedbackStore
from app.kafka.consumer import RecordProcessor, ResilientConsumer, client_id, start_with_retry
from app.kafka.envelope import (
    GROUP_FEEDBACK,
    GROUP_SCORING,
    TOPIC_CASE_EVENTS,
    TOPIC_PAYMENT_EVENTS,
    TOPIC_RISK_COMMANDS,
)
from app.kafka.handlers import FeedbackHandler, RiskCommandHandler
from app.scoring import ScoringService

logger = logging.getLogger(__name__)

KafkaStatus = Literal["UP", "STARTING", "DOWN"]


class KafkaRuntime:
    def __init__(
        self,
        settings: Settings,
        redis: Redis,
        scoring: ScoringService,
        engine: FeatureEngine,
        feedback: FeedbackStore,
    ) -> None:
        self._settings = settings
        self._redis = redis
        self._scoring = scoring
        self._engine = engine
        self._feedback = feedback
        self._consumers: list[ResilientConsumer] = []
        self._stopped = False

    @property
    def status(self) -> KafkaStatus:
        if self._stopped:
            return "DOWN"
        if self._consumers and all(consumer.status == "UP" for consumer in self._consumers):
            return "UP"
        return "STARTING"

    def _create_producer(self) -> AIOKafkaProducer:
        return AIOKafkaProducer(
            bootstrap_servers=self._settings.kafka_bootstrap_servers,
            client_id=client_id("fraud-service-producer"),
            acks="all",
            enable_idempotence=True,
            linger_ms=2,
        )

    def _processor(
        self, group_id: str, producer: AIOKafkaProducer, handler: RiskCommandHandler | FeedbackHandler
    ) -> RecordProcessor:
        return RecordProcessor(
            group_id=group_id,
            redis=self._redis,
            producer=producer,
            handler=handler,
            max_retries=self._settings.kafka_max_retries,
            backoff_seconds=self._settings.kafka_retry_backoff_seconds,
        )

    async def run(self, stop: asyncio.Event) -> None:
        producer = await start_with_retry(self._create_producer, AIOKafkaProducer.start, stop, "producer")
        if producer is None:
            self._stopped = True
            return
        bootstrap = self._settings.kafka_bootstrap_servers
        self._consumers = [
            ResilientConsumer(
                topics=[TOPIC_RISK_COMMANDS],
                group_id=GROUP_SCORING,
                bootstrap_servers=bootstrap,
                processor=self._processor(GROUP_SCORING, producer, RiskCommandHandler(self._scoring, producer)),
            ),
            ResilientConsumer(
                topics=[TOPIC_PAYMENT_EVENTS, TOPIC_CASE_EVENTS],
                group_id=GROUP_FEEDBACK,
                bootstrap_servers=bootstrap,
                processor=self._processor(GROUP_FEEDBACK, producer, FeedbackHandler(self._engine, self._feedback)),
            ),
        ]
        try:
            await asyncio.gather(*(consumer.run(stop) for consumer in self._consumers))
        finally:
            self._stopped = True
            await producer.stop()
            logger.info("kafka runtime stopped")
