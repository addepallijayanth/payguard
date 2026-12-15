import time
import uuid
from collections.abc import Callable, Iterator
from functools import partial
from typing import Any

import fakeredis
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.auth import TokenVerifier
from app.config import Settings
from app.features.definitions import FEATURE_NAMES
from app.main import create_app
from factories import AJIT_INR, SANIDHYA_INR, assert_valid, make_command, new_id, score_risk_payload


def score_for_real(client: TestClient, **overrides: Any) -> dict[str, Any]:
    services = client.app.state.services
    result = client.portal.call(partial(services.scoring.score, make_command(**overrides), dry_run=False))
    return result.model_dump(mode="json")


def test_health_reports_dependencies(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "UP",
        "redis": "UP",
        "kafka": "DISABLED",
        "modelLoaded": False,
        "modelVersion": "rules-only",
        "rulesVersion": 1,
    }
    assert response.headers["x-correlation-id"]


def test_correlation_id_is_echoed(client: TestClient) -> None:
    response = client.get("/health/live", headers={"X-Correlation-Id": "corr-123"})
    assert response.headers["x-correlation-id"] == "corr-123"


def test_metrics_use_contract_names(client: TestClient) -> None:
    score_for_real(client, country="KP")
    text = client.get("/metrics").text
    for name in (
        "fraud_scoring_latency_seconds_bucket",
        "fraud_score_bucket",
        'fraud_decisions_total{decision="DECLINE"}',
        'fraud_rule_hits_total{rule="BLOCKED_COUNTRY"}',
        'fraud_model_info{version="rules-only"} 1.0',
    ):
        assert name in text


def test_what_if_scoring_is_a_dry_run(client: TestClient) -> None:
    payload = score_risk_payload()
    first = client.post("/api/fraud/score", json=payload)
    assert first.status_code == 200
    body = first.json()
    assert_valid("risk-scored.schema.json", body)
    assert body["paymentId"] == payload["paymentId"]
    assert body["modelVersion"] == "rules-only"
    assert list(body["features"]) == list(FEATURE_NAMES)

    second = client.post("/api/fraud/score", json=payload | {"paymentId": new_id()})
    assert second.json()["features"]["velocity_1m"] == 1.0  # nothing was recorded


def test_what_if_fills_in_payment_id_time_and_channel(client: TestClient) -> None:
    payload = score_risk_payload()
    for key in ("paymentId", "initiatedAt", "channel"):
        payload.pop(key)
    response = client.post("/api/fraud/score", json=payload)
    assert response.status_code == 200
    uuid.UUID(response.json()["paymentId"])


def test_blocked_country_is_declined_with_a_rule_reason(client: TestClient) -> None:
    body = client.post("/api/fraud/score", json=score_risk_payload(country="KP")).json()
    assert body["decision"] == "DECLINE"
    assert body["rulesTriggered"] == ["BLOCKED_COUNTRY"]
    assert body["reasons"][0] == {
        "code": "BLOCKED_COUNTRY",
        "description": "Payment initiated from a sanctioned or blocked country",
        "contribution": 1.0,
    }


def test_real_scoring_records_velocity(client: TestClient) -> None:
    for _ in range(6):
        result = score_for_real(client, paymentId=new_id())
    assert result["features"]["velocity_1m"] == 6.0
    assert "VELOCITY_BURST" in result["rulesTriggered"]
    assert result["decision"] in {"REVIEW", "DECLINE"}


def test_invalid_request_is_problem_json(client: TestClient) -> None:
    response = client.post("/api/fraud/score", json={"amountMinor": -5})
    assert response.status_code == 400
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["status"] == 400
    assert body["errors"]
    assert body["correlationId"] == response.headers["x-correlation-id"]


def test_rules_round_trip_and_update(client: TestClient) -> None:
    current = client.get("/api/fraud/rules").json()
    assert current["version"] == 1
    assert current["blockedCountries"] == ["KP", "IR", "SY", "CU"]
    assert len(current["rules"]) == 6

    current["thresholds"]["review"] = 0.25
    updated = client.put("/api/fraud/rules", json=current)
    assert updated.status_code == 200
    assert updated.json()["version"] == 2
    assert updated.json()["thresholds"]["review"] == 0.25
    assert client.get("/api/fraud/rules").json()["version"] == 2


def test_unsafe_rule_expression_is_rejected(client: TestClient) -> None:
    current = client.get("/api/fraud/rules").json()
    current["rules"][0]["when"] = "__import__('os').system('id') == 0"
    response = client.put("/api/fraud/rules", json=current)
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.json()["errors"][0]["field"] == "rules[0].when"
    assert client.get("/api/fraud/rules").json()["version"] == 1


def test_model_info_in_rules_only_mode(client: TestClient) -> None:
    body = client.get("/api/fraud/model").json()
    assert body["version"] == "rules-only"
    assert body["features"] == list(FEATURE_NAMES)
    assert body["thresholds"] == {"review": 0.3, "decline": 0.8}
    assert set(body["metrics"]) == {"prAuc", "rocAuc", "precision", "recall", "f1", "threshold"}


def test_network_graph_after_scoring(client: TestClient) -> None:
    score_for_real(client, fromAccountId=SANIDHYA_INR, deviceId="shared-device")
    score_for_real(client, fromAccountId=AJIT_INR, deviceId="shared-device", customerId="ajit-m")
    graph = client.get(f"/api/fraud/network/{SANIDHYA_INR}").json()
    assert graph["accountId"] == SANIDHYA_INR
    assert graph["linkedAccountCount"] == 1
    assert {node["type"] for node in graph["nodes"]} == {"ACCOUNT", "DEVICE", "IP"}
    assert {"source": AJIT_INR, "target": "device:shared-device", "type": "USED_DEVICE"} in graph["edges"]


def test_drift_endpoint_shape(client: TestClient) -> None:
    body = client.get("/api/fraud/drift").json()
    assert set(body) == {"computedAt", "sampleSize", "features"}
    assert body["features"] == []  # rules-only mode has no reference histograms


def test_unknown_route_is_problem_json(client: TestClient) -> None:
    response = client.get("/api/fraud/unknown")
    assert response.status_code == 404
    assert response.headers["content-type"].startswith("application/problem+json")


# --------------------------------------------------------------------------- authentication


class _StaticKeys:
    """Stands in for PyJWKClient: returns an object whose ``.key`` is the RSA public key."""

    def __init__(self, public_key: Any) -> None:
        self.key = public_key

    def get_signing_key_from_jwt(self, token: str) -> Any:
        return self


@pytest.fixture(scope="module")
def private_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture
def secured(
    settings: Settings, redis_server: fakeredis.FakeServer, private_key: rsa.RSAPrivateKey
) -> Iterator[TestClient]:
    secure_settings = settings.model_copy(update={"auth_enabled": True})
    app = create_app(
        secure_settings,
        redis_factory=lambda: fakeredis.FakeAsyncRedis(server=redis_server, decode_responses=True),
    )
    with TestClient(app) as test_client:
        test_client.app.state.services.token_verifier = TokenVerifier(
            secure_settings, jwks_client=_StaticKeys(private_key.public_key())
        )
        yield test_client


@pytest.fixture
def token(settings: Settings, private_key: rsa.RSAPrivateKey) -> Callable[..., str]:
    def issue(*roles: str, **claims: Any) -> str:
        now = int(time.time())
        payload = {
            "iss": settings.jwt_issuer,
            "aud": ["payguard-api", "account"],
            "sub": "user-1",
            "preferred_username": "deepika-p",
            "iat": now,
            "exp": now + 300,
            "realm_access": {"roles": list(roles)},
        }
        payload.update(claims)
        return jwt.encode(payload, private_key, algorithm="RS256", headers={"kid": "test"})

    return issue


def bearer(value: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {value}"}


def test_missing_token_is_401(secured: TestClient) -> None:
    response = secured.get("/api/fraud/rules")
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Bearer")
    assert response.headers["content-type"].startswith("application/problem+json")


def test_probes_stay_public(secured: TestClient) -> None:
    assert secured.get("/health").status_code == 200
    assert secured.get("/metrics").status_code == 200


def test_roles_are_enforced(secured: TestClient, token: Callable[..., str]) -> None:
    assert secured.get("/api/fraud/rules", headers=bearer(token("CUSTOMER"))).status_code == 403
    analyst = bearer(token("ANALYST"))
    rules = secured.get("/api/fraud/rules", headers=analyst)
    assert rules.status_code == 200
    assert secured.put("/api/fraud/rules", json=rules.json(), headers=analyst).status_code == 403
    admin = bearer(token("ADMIN", preferred_username="jayanth-a"))
    assert secured.put("/api/fraud/rules", json=rules.json(), headers=admin).status_code == 200


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": "another-api"},
        {"iss": "http://evil.example/realms/payguard"},
        {"exp": int(time.time()) - 3600},
    ],
)
def test_invalid_tokens_are_401(secured: TestClient, token: Callable[..., str], claims: dict[str, Any]) -> None:
    response = secured.get("/api/fraud/model", headers=bearer(token("ANALYST", **claims)))
    assert response.status_code == 401
