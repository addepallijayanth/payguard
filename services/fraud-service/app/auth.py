"""Keycloak JWT validation (RS256 via a cached JWKS client) and role-based access."""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, Any, Protocol

import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWK, PyJWKClient
from jwt.exceptions import InvalidTokenError, PyJWKClientError

from app.config import Settings
from app.errors import ProblemError

logger = logging.getLogger(__name__)

_LEEWAY_SECONDS = 30
_WWW_AUTHENTICATE = {"WWW-Authenticate": 'Bearer realm="payguard"'}


@dataclass(frozen=True, slots=True)
class Principal:
    username: str
    roles: frozenset[str]


DEV_PRINCIPAL = Principal(username="dev-admin", roles=frozenset({"ADMIN", "ANALYST"}))


def _unauthorized(detail: str) -> ProblemError:
    return ProblemError(401, "Unauthorized", detail, headers=_WWW_AUTHENTICATE)


class SigningKeySource(Protocol):
    def get_signing_key_from_jwt(self, token: str) -> PyJWK: ...


class TokenVerifier:
    """Validates signature (keys from ``JWKS_URL``), expiry, ``iss`` and ``aud``.

    The issuer is compared with the configured public issuer and keys are fetched from the
    internal JWKS URL; issuer discovery is never used (contracts section 2).
    """

    def __init__(self, settings: Settings, jwks_client: SigningKeySource | None = None) -> None:
        self._issuer = settings.jwt_issuer
        self._audience = settings.jwt_audience
        self._jwks = jwks_client or PyJWKClient(settings.jwks_url, cache_keys=True, lifespan=300, timeout=5)

    def verify(self, token: str) -> Principal:
        try:
            signing_key = self._jwks.get_signing_key_from_jwt(token)
            claims: dict[str, Any] = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                audience=self._audience,
                issuer=self._issuer,
                leeway=_LEEWAY_SECONDS,
                options={"require": ["exp", "iat", "iss", "aud"]},
            )
        except PyJWKClientError as exc:
            logger.warning("signing key lookup failed", extra={"error": str(exc)})
            raise _unauthorized("Unable to verify the token signing key") from exc
        except InvalidTokenError as exc:
            raise _unauthorized(f"Invalid token: {exc}") from exc
        realm_access = claims.get("realm_access")
        roles = realm_access.get("roles", []) if isinstance(realm_access, dict) else []
        username = claims.get("preferred_username") or claims.get("sub") or "unknown"
        return Principal(username=str(username), roles=frozenset(str(role) for role in roles))


_bearer = HTTPBearer(auto_error=False)


def get_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> Principal:
    """Sync on purpose: FastAPI runs it in the threadpool, so a JWKS fetch never blocks the loop."""
    services = request.app.state.services
    if services.token_verifier is None:  # AUTH_ENABLED=false (tests, local experiments)
        return DEV_PRINCIPAL
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise _unauthorized("A bearer token is required")
    return services.token_verifier.verify(credentials.credentials)


def require_roles(*roles: str) -> Callable[[Principal], Principal]:
    allowed = frozenset(roles)

    def dependency(principal: Annotated[Principal, Depends(get_principal)]) -> Principal:
        if principal.roles.isdisjoint(allowed):
            raise ProblemError(403, "Forbidden", f"Requires one of the roles: {', '.join(sorted(allowed))}")
        return principal

    return dependency
