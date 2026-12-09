"""Shared fixtures. The environment is configured before any ``app`` module is imported."""

import os
from collections.abc import AsyncIterator, Iterator
from pathlib import Path

os.environ["KAFKA_ENABLED"] = "false"
os.environ["AUTH_ENABLED"] = "false"
os.environ["OTEL_EXPORTER_OTLP_ENDPOINT"] = ""
os.environ["LOG_LEVEL"] = "WARNING"
os.environ["MODEL_DIR"] = str(Path(__file__).parent / "no-model")  # rules-only unless a test trains one

import fakeredis
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.features.engine import FeatureEngine
from app.features.memory_store import InMemoryFeatureStore
from app.features.redis_store import RedisFeatureStore


@pytest.fixture
def redis_server() -> fakeredis.FakeServer:
    return fakeredis.FakeServer()


@pytest.fixture
async def redis(redis_server: fakeredis.FakeServer) -> AsyncIterator[fakeredis.FakeAsyncRedis]:
    client = fakeredis.FakeAsyncRedis(server=redis_server, decode_responses=True)
    yield client
    await client.aclose()


@pytest.fixture
def memory_engine() -> FeatureEngine:
    return FeatureEngine(InMemoryFeatureStore())


@pytest.fixture
def redis_engine(redis: fakeredis.FakeAsyncRedis) -> FeatureEngine:
    return FeatureEngine(RedisFeatureStore(redis))


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        kafka_enabled=False,
        auth_enabled=False,
        otel_exporter_otlp_endpoint="",
        model_dir=tmp_path / "no-model",
        log_level="WARNING",
    )


@pytest.fixture
def client(settings: Settings, redis_server: fakeredis.FakeServer) -> Iterator[TestClient]:
    from app.main import create_app

    app = create_app(
        settings, redis_factory=lambda: fakeredis.FakeAsyncRedis(server=redis_server, decode_responses=True)
    )
    with TestClient(app) as test_client:
        yield test_client
