"""RFC 9457 ``application/problem+json`` errors (contracts section 1). Stack traces never leak."""

import logging
from collections.abc import Sequence

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.logging_setup import correlation_id_var
from app.schemas import FieldError, ProblemDetail

logger = logging.getLogger(__name__)

PROBLEM_JSON = "application/problem+json"
_PROBLEM_BASE = "https://payguard.dev/problems/"
_SLUGS = {
    400: "validation",
    401: "unauthorized",
    403: "forbidden",
    404: "not-found",
    405: "method-not-allowed",
    409: "conflict",
    422: "unprocessable",
    503: "service-unavailable",
}


class ProblemError(Exception):
    """Raise anywhere in a request to answer with an RFC 9457 problem document."""

    def __init__(
        self,
        status: int,
        title: str,
        detail: str | None = None,
        *,
        errors: Sequence[tuple[str, str]] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(detail or title)
        self.status = status
        self.title = title
        self.detail = detail
        self.errors = list(errors) if errors else None
        self.headers = headers


def problem_response(
    request: Request,
    status: int,
    title: str,
    detail: str | None = None,
    *,
    errors: Sequence[tuple[str, str]] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    problem = ProblemDetail(
        type=_PROBLEM_BASE + _SLUGS.get(status, "internal" if status >= 500 else "error"),
        title=title,
        status=status,
        detail=detail,
        instance=request.url.path,
        correlation_id=correlation_id_var.get(),
        errors=[FieldError(field=field, message=message) for field, message in errors] if errors else None,
    )
    return JSONResponse(
        problem.model_dump(mode="json", exclude_none=True),
        status_code=status,
        media_type=PROBLEM_JSON,
        headers=headers,
    )


async def _problem_error(request: Request, exc: ProblemError) -> JSONResponse:
    return problem_response(request, exc.status, exc.title, exc.detail, errors=exc.errors, headers=exc.headers)


async def _http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    title = {404: "Not Found", 405: "Method Not Allowed"}.get(exc.status_code, "Request failed")
    return problem_response(request, exc.status_code, title, str(exc.detail), headers=exc.headers)


async def _validation_exception(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [
        (".".join(str(part) for part in error.get("loc", ()) if part != "body") or "body", str(error.get("msg")))
        for error in exc.errors()
    ]
    return problem_response(request, 400, "Validation failed", "The request is invalid", errors=errors)


async def _unhandled_exception(request: Request, exc: Exception) -> JSONResponse:
    logger.error("unhandled error", exc_info=exc, extra={"path": request.url.path})
    return problem_response(request, 500, "Internal Server Error", "An unexpected error occurred")


def install_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ProblemError, _problem_error)
    app.add_exception_handler(StarletteHTTPException, _http_exception)
    app.add_exception_handler(RequestValidationError, _validation_exception)
    app.add_exception_handler(Exception, _unhandled_exception)
