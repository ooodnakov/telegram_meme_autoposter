"""Authentication, session, language, health, and public config routes."""

from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Form, HTTPException, Request, Response, status
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from loguru import logger
from valkey.exceptions import ValkeyError

import telegram_auto_poster.web.app as web_app

router = APIRouter()


@router.get("/health", response_class=JSONResponse)
async def health_check() -> JSONResponse:
    """Fast liveness endpoint with bounded internal dependency check."""

    valkey_status = "ok"
    try:
        client = web_app.get_async_redis_client()
        pong = await asyncio.wait_for(
            client.ping(), timeout=web_app.HEALTH_CHECK_TIMEOUT_SECONDS
        )
        if not pong:
            valkey_status = "unavailable"
    except Exception:
        valkey_status = "unavailable"

    overall_status = "ok" if valkey_status == "ok" else "degraded"
    return JSONResponse(
        {
            "status": overall_status,
            "checks": {"valkey": valkey_status},
        }
    )


@router.get("/api/config", response_class=JSONResponse)
@router.get("/api/public-config", response_class=JSONResponse)
async def api_config() -> JSONResponse:
    """Return public frontend bootstrap configuration."""

    return JSONResponse(
        {
            "botUsername": web_app.CONFIG.bot.bot_username,
            "defaultLanguage": web_app.CONFIG.i18n.default,
        }
    )


@router.post("/auth", response_class=JSONResponse)
async def auth_post(request: Request) -> Response:
    """Validate Telegram login payload and establish a session."""

    try:
        data = await request.json()
    except (ValueError, json.JSONDecodeError):
        return Response(status_code=status.HTTP_400_BAD_REQUEST, content="Invalid JSON")
    if not isinstance(data, dict):
        return Response(status_code=status.HTTP_400_BAD_REQUEST, content="Invalid data")
    if not web_app.validate_telegram_login(
        data, web_app.CONFIG.bot.bot_token.get_secret_value()
    ):
        return Response(status_code=status.HTTP_400_BAD_REQUEST, content="Invalid data")
    user_id = web_app._parse_telegram_user_id(data)
    if user_id is None:
        return Response(status_code=status.HTTP_400_BAD_REQUEST, content="Invalid id")
    if user_id not in (web_app.CONFIG.bot.admin_ids or []):
        return Response(status_code=status.HTTP_403_FORBIDDEN, content="Unauthorized")

    received_hash = str(data.get("hash", ""))
    try:
        consumed = await web_app._consume_telegram_auth_hash(received_hash)
    except ValkeyError:
        logger.error("Valkey unavailable during Telegram auth replay check")
        return Response(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content="Authentication service unavailable",
        )
    if not consumed:
        return Response(
            status_code=status.HTTP_400_BAD_REQUEST,
            content="Auth payload already used",
        )

    web_app._establish_admin_session(request, user_id, data)
    return JSONResponse({"status": "ok"})


@router.get("/auth", response_class=HTMLResponse)
async def auth_get(request: Request) -> Response:
    """Validate Telegram login payload and establish a session."""

    data: dict[str, str | int] = dict(request.query_params)
    if not data:
        return Response(status_code=status.HTTP_400_BAD_REQUEST, content="Missing data")
    if not web_app.validate_telegram_login(
        data, web_app.CONFIG.bot.bot_token.get_secret_value()
    ):
        return Response(status_code=status.HTTP_400_BAD_REQUEST, content="Invalid data")
    user_id = web_app._parse_telegram_user_id(data)
    if user_id is None:
        return Response(status_code=status.HTTP_400_BAD_REQUEST, content="Invalid id")
    if user_id not in (web_app.CONFIG.bot.admin_ids or []):
        return Response(status_code=status.HTTP_403_FORBIDDEN, content="Unauthorized")

    received_hash = str(data.get("hash", ""))
    try:
        consumed = await web_app._consume_telegram_auth_hash(received_hash)
    except ValkeyError:
        logger.error("Valkey unavailable during Telegram auth replay check")
        return Response(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content="Authentication service unavailable",
        )
    if not consumed:
        return Response(
            status_code=status.HTTP_400_BAD_REQUEST,
            content="Auth payload already used",
        )

    web_app._establish_admin_session(request, user_id, data)
    return HTMLResponse(
        """
        <!doctype html>
        <html>
          <body>
            <script>
              try {
                if (window.opener) {
                  window.opener.location.reload();
                  window.close();
                } else {
                  window.location.href = "/";
                }
              } catch (err) {
                window.location.href = "/";
              }
            </script>
            Authentication complete.
          </body>
        </html>
        """.strip()
    )


@router.post("/logout")
async def logout_post(request: Request) -> Response:
    """Clear the current session for API callers."""

    request.session.clear()
    return JSONResponse({"status": "ok"})


@router.post("/language")
async def change_language(
    request: Request,
    lang: str = Form(...),
    next_url: str = Form(alias="next", default="/"),
) -> Response:
    """Persist the selected language in the session and redirect back."""

    if lang not in web_app.LANGUAGES:
        return JSONResponse(
            {"status": "error", "detail": "invalid language"},
            status_code=400,
        )
    request.session["language"] = lang
    if web_app._is_background_request(request):
        return JSONResponse({"status": "ok", "language": lang})
    return RedirectResponse(
        url=web_app._safe_redirect_target(next_url),
        status_code=status.HTTP_303_SEE_OTHER,
    )


@router.get("/api/session")
async def api_session(request: Request) -> JSONResponse:
    """Return the authenticated admin session."""

    return JSONResponse(web_app._session_payload(request))


@router.post("/api/session/language")
@router.post("/api/language")
async def api_session_language(
    request: Request, payload: web_app.LanguageRequest
) -> JSONResponse:
    """Update the dashboard language."""

    if payload.language not in web_app.LANGUAGES:
        raise HTTPException(status_code=400, detail="invalid language")
    request.session["language"] = payload.language
    return JSONResponse({"status": "ok", "language": payload.language})


@router.get("/login", response_class=HTMLResponse)
async def login_view() -> HTMLResponse:
    """Serve the React login route."""

    return web_app._render_spa_shell()
