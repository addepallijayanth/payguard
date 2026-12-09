"""Service container stored on ``app.state.services`` for request handlers."""

from dataclasses import dataclass

from fastapi import Request
from redis.asyncio import Redis

from app.auth import TokenVerifier
from app.config import Settings
from app.drift import DriftMonitor
from app.features.engine import FeatureEngine
from app.features.store import FeatureStore
from app.kafka.runtime import KafkaRuntime
from app.model.scorer import RiskModel
from app.rules.manager import RulesManager
from app.scoring import ScoringService


@dataclass(slots=True)
class Services:
    settings: Settings
    redis: Redis
    store: FeatureStore
    engine: FeatureEngine
    rules: RulesManager
    model: RiskModel
    scoring: ScoringService
    drift: DriftMonitor
    kafka: KafkaRuntime | None
    token_verifier: TokenVerifier | None


def get_services(request: Request) -> Services:
    services: Services = request.app.state.services
    return services
