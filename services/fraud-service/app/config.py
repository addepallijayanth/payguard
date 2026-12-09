"""Runtime configuration (environment variables from contracts section 3)."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_SERVICE_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    """Service settings. Defaults match the docker-compose network (contracts section 3)."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    kafka_bootstrap_servers: str = "kafka:9092"
    kafka_enabled: bool = True
    redis_url: str = "redis://valkey:6379/0"

    auth_enabled: bool = True
    jwks_url: str = "http://keycloak:8080/realms/payguard/protocol/openid-connect/certs"
    jwt_issuer: str = "http://localhost:8180/realms/payguard"
    jwt_audience: str = "payguard-api"

    # In the container these resolve to /app/models/current and /app/app/rules/rules.yaml.
    model_dir: Path = _SERVICE_ROOT / "models" / "current"
    rules_file: Path = _SERVICE_ROOT / "app" / "rules" / "rules.yaml"

    # An empty value disables trace export (spans are still created and propagated).
    otel_exporter_otlp_endpoint: str | None = "http://otel-collector:4318"
    otel_service_name: str = "fraud-service"
    log_level: str = "INFO"

    # Operational tuning (not part of the contract; safe defaults).
    rules_poll_interval_seconds: float = Field(default=10.0, gt=0)
    drift_interval_seconds: float = Field(default=60.0, gt=0)
    drift_window_size: int = Field(default=5000, ge=100)
    drift_min_samples: int = Field(default=50, ge=1)
    kafka_max_retries: int = Field(default=3, ge=0)
    kafka_retry_backoff_seconds: float = Field(default=0.5, gt=0)


@lru_cache
def get_settings() -> Settings:
    return Settings()
