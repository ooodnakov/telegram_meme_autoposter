"""Administrative dashboard API and SPA entrypoint."""

from __future__ import annotations

import asyncio
import datetime
import importlib
import inspect
import json
import mimetypes
import os
import pydoc
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import (
    AsyncGenerator,
    AsyncIterator,
    Awaitable,
    Callable,
    Mapping,
    Sequence,
    TypedDict,
)
from urllib.parse import urlparse
from weakref import WeakKeyDictionary

from fastapi import FastAPI, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    RedirectResponse,
)
from fastapi.staticfiles import StaticFiles
from loguru import logger
from miniopy_async.error import MinioException, S3Error
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.sessions import SessionMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send
from telegram import Bot
from telegram.error import TelegramError
from valkey.exceptions import ValkeyError

from telegram_auto_poster.config import (
    BUCKET_MAIN,
    CONFIG,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    SUGGESTION_CAPTION,
    TRASH_PATH,
    VIDEOS_PATH,
    Config,
    get_config,
    get_config_path,
    get_env_overridden_fields,
    is_config_writable,
)
from telegram_auto_poster.config import (
    ConfigWriteError as ConfigWriteError,
)
from telegram_auto_poster.config import (
    reload_config_if_changed as reload_config_if_changed,
)
from telegram_auto_poster.config import (
    update_config_ini as update_config_ini,
)
from telegram_auto_poster.media.photo import (
    add_watermark_to_image as add_watermark_to_image,
)
from telegram_auto_poster.media.video import (
    POSTERS_PATH,
    video_poster_object_name,
)
from telegram_auto_poster.media.video import (
    add_watermark_to_video as add_watermark_to_video,
)
from telegram_auto_poster.media.video import (
    generate_video_poster as generate_video_poster,
)
from telegram_auto_poster.utils.channel_analytics import (
    get_cached_channel_analytics,
)
from telegram_auto_poster.utils.channel_analytics import (
    get_channel_analytics_history as get_channel_analytics_history,
)
from telegram_auto_poster.utils.channel_analytics import (
    get_channel_analytics_history_count as get_channel_analytics_history_count,
)
from telegram_auto_poster.utils.db import (
    EVENT_HISTORY_LIMIT,
    _redis_key,
    add_event_history_entry,
    add_scheduled_post,
    clear_event_history,
    decrement_batch_count,
    get_async_redis_client,
    get_batch_count,
    get_event_history,
    get_event_history_count,
    get_scheduled_posts,
    get_scheduled_posts_count,
    get_scheduled_time,
    get_trashed_posts_count,
    increment_batch_count,
    remove_scheduled_post,
)
from telegram_auto_poster.utils.deduplication import (
    add_approved_hash,
    calculate_image_hash,
    calculate_video_hash,
)
from telegram_auto_poster.utils.general import (
    MinioError,
    TelegramMediaError,
    cleanup_temp_file,
    download_from_minio,
    prepare_group_items,
    send_group_media,
    send_media_to_telegram,
)
from telegram_auto_poster.utils.jobs import job_manager
from telegram_auto_poster.utils.scheduler import (
    find_next_available_slot,
)
from telegram_auto_poster.utils.scheduler import (
    get_schedule_pause_state as get_schedule_pause_state,
)
from telegram_auto_poster.utils.scheduler import (
    reorder_scheduled_posts as reorder_scheduled_posts,
)
from telegram_auto_poster.utils.scheduler import (
    set_schedule_pause as set_schedule_pause,
)
from telegram_auto_poster.utils.stats import stats
from telegram_auto_poster.utils.storage import build_submission_search_text, storage
from telegram_auto_poster.utils.timezone import UTC, now_utc, parse_to_utc_timestamp
from telegram_auto_poster.utils.trash import (
    delete_from_trash,
    move_to_trash,
    purge_expired_trash,
    restore_from_trash,
)
from telegram_auto_poster.web.auth import (
    validate_telegram_login as validate_telegram_login,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_DIR = REPO_ROOT / "frontend"
FRONTEND_DIST_DIR = FRONTEND_DIR / "dist"
FRONTEND_INDEX = FRONTEND_DIST_DIR / "index.html"
WATERMARKS_DIR = Path("watermarks")

LANGUAGES: dict[str, str] = {
    "ru": "Русский",
    "en": "English",
}
if CONFIG.i18n.default not in LANGUAGES:
    LANGUAGES[CONFIG.i18n.default] = CONFIG.i18n.default

SPA_PUBLIC_PATHS = {
    "/login",
    "/auth",
    "/logout",
    "/language",
    "/health",
    "/api/config",
    "/api/public-config",
    "/favicon.ico",
    "/robots.txt",
    "/placeholder.svg",
    "/manifest.webmanifest",
    "/icon.svg",
    "/icon-192.png",
    "/icon-512.png",
}
SPA_PUBLIC_PREFIXES = ("/assets",)
SPA_RESERVED_PREFIXES = ("api/", "assets/", "pydoc/", "media/")
SPA_RESERVED_PATHS = {
    "auth",
    "logout",
    "language",
    "health",
    "pydoc",
    "favicon.ico",
    "robots.txt",
    "placeholder.svg",
    "manifest.webmanifest",
    "icon.svg",
    "icon-192.png",
    "icon-512.png",
}
ALLOWED_ORIGINS = frozenset({"suggestions", "posts", "batch", "queue", "trash"})
CSRF_PROTECTED_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
TELEGRAM_AUTH_MAX_AGE_SECONDS = 86400
HEALTH_CHECK_TIMEOUT_SECONDS = 1.5
ALLOWED_PYDOC_MODULES = frozenset(
    {
        "telegram_auto_poster",
        "telegram_auto_poster.config",
        "telegram_auto_poster.main",
        "telegram_auto_poster.bot",
        "telegram_auto_poster.bot.bot",
        "telegram_auto_poster.bot.callbacks",
        "telegram_auto_poster.bot.commands",
        "telegram_auto_poster.bot.handlers",
        "telegram_auto_poster.bot.permissions",
        "telegram_auto_poster.client",
        "telegram_auto_poster.client.client",
        "telegram_auto_poster.media",
        "telegram_auto_poster.media.photo",
        "telegram_auto_poster.media.video",
        "telegram_auto_poster.utils",
        "telegram_auto_poster.utils.caption",
        "telegram_auto_poster.utils.channel_analytics",
        "telegram_auto_poster.utils.db",
        "telegram_auto_poster.utils.deduplication",
        "telegram_auto_poster.utils.general",
        "telegram_auto_poster.utils.i18n",
        "telegram_auto_poster.utils.jobs",
        "telegram_auto_poster.utils.logger_setup",
        "telegram_auto_poster.utils.scheduler",
        "telegram_auto_poster.utils.stats",
        "telegram_auto_poster.utils.storage",
        "telegram_auto_poster.utils.timezone",
        "telegram_auto_poster.utils.trash",
        "telegram_auto_poster.utils.ui",
        "telegram_auto_poster.web",
        "telegram_auto_poster.web.app",
        "telegram_auto_poster.web.auth",
        "telegram_auto_poster.web.routers",
        "telegram_auto_poster.web.routers.auth",
        "telegram_auto_poster.web.routers.events",
        "telegram_auto_poster.web.routers.jobs",
        "telegram_auto_poster.web.routers.media",
        "telegram_auto_poster.web.routers.queue",
        "telegram_auto_poster.web.routers.settings",
        "telegram_auto_poster.web.routers.stats",
        "telegram_auto_poster.web.routers.upload",
    }
)
METADATA_LOOKUP_BATCH_SIZE = 50
POSTS_SUMMARY_CACHE_TTL_SECONDS = 30
POSTS_SUMMARY_CACHE_KEY = "web:posts:summary:v1"
POSTS_SUMMARY_COUNTS_CACHE_KEY = "web:posts:summary:counts:v1"
MAX_BULK_ACTION_GROUPS = 100
MAX_CAPTION_LENGTH = 1024
SSE_POLL_INTERVAL_SECONDS = 5.0
SSE_HEARTBEAT_INTERVAL_SECONDS = 20.0
_FRONTEND_INDEX_CACHE: dict[Path, tuple[int, str]] = {}
_POSTS_SUMMARY_INFLIGHT: WeakKeyDictionary[
    asyncio.AbstractEventLoop, asyncio.Task[list[dict[str, object]]]
] = WeakKeyDictionary()


class ActionRequest(BaseModel):
    """JSON payload for moderation actions."""

    path: str | None = None
    paths: list[str] = Field(default_factory=list)
    action: str
    origin: str = "suggestions"


class BulkActionRequest(BaseModel):
    """JSON payload for bulk moderation actions across media groups."""

    action: str
    origin: str = "posts"
    groups: list[list[str]] = Field(default_factory=list)


class MediaCaptionRequest(BaseModel):
    """JSON payload for editing media caption and attribution settings."""

    path: str | None = None
    paths: list[str] = Field(default_factory=list)
    caption: str | None = None
    include_attribution: bool | None = None


class ManualScheduleRequest(BaseModel):
    """JSON payload for manual scheduling."""

    scheduled_at: str
    path: str | None = None
    paths: list[str] = Field(default_factory=list)
    origin: str = "batch"


class QueueScheduleRequest(BaseModel):
    """JSON payload for queue rescheduling."""

    path: str
    scheduled_at: str


class PathListRequest(BaseModel):
    """JSON payload containing one or more paths."""

    path: str | None = None
    paths: list[str] = Field(default_factory=list)


class PurgeStaleRequest(BaseModel):
    """JSON payload for purging stale pending media items into trash."""

    older_than_days: int = Field(ge=1, le=3650)


class QueuePauseRequest(BaseModel):
    """JSON payload for updating scheduled auto-posting pause state."""

    paused: bool
    duration_hours: float | None = Field(default=None, gt=0, le=8760)
    until_tomorrow: bool = False
    indefinite: bool = False


class QueueReorderRequest(BaseModel):
    """JSON payload for reordering scheduled queue entries."""

    paths: list[str] = Field(default_factory=list)


class LanguageRequest(BaseModel):
    """JSON payload for changing dashboard language."""

    language: str


class ResetRequest(BaseModel):
    """JSON payload for reset actions."""

    next: str = "/"


class ChannelSettingsRequest(BaseModel):
    """JSON payload for updating the monitored source channel list in ``config.ini``."""

    selected_chats: list[str] = Field(default_factory=list)


class _StrictSettingsModel(BaseModel):
    """Base model that rejects unknown or uneditable config keys."""

    model_config = ConfigDict(extra="forbid")


class TelegramSettingsPatch(_StrictSettingsModel):
    target_channels: list[str] | None = None


class ChatsSettingsPatch(_StrictSettingsModel):
    selected_chats: list[str] | None = None
    luba_chat: str | None = None


class BotSettingsPatch(_StrictSettingsModel):
    admin_ids: list[int] | None = None
    prompt_target_channel: bool | None = None


class ScheduleSettingsPatch(_StrictSettingsModel):
    quiet_hours_start: int | None = Field(default=None, ge=0, le=23)
    quiet_hours_end: int | None = Field(default=None, ge=0, le=23)
    interval_minutes: int | None = Field(default=None, ge=5, le=1440)
    jitter_minutes: int | None = Field(default=None, ge=0, le=60)
    low_queue_threshold: int | None = Field(default=None, ge=0, le=100)
    low_queue_alert_enabled: bool | None = None


class FilterSettingsPatch(_StrictSettingsModel):
    enabled: bool | None = None
    stop_words: list[str] | None = None
    stop_regex: str | None = None
    skip_links: bool | None = None
    skip_buttons: bool | None = None
    skip_erid: bool | None = None


class DeduplicationSettingsPatch(_StrictSettingsModel):
    enabled: bool | None = None
    hamming_threshold: int | None = Field(default=None, ge=0, le=32)


class BacklogSettingsPatch(_StrictSettingsModel):
    auto_trash_days: int | None = Field(default=None, ge=0, le=3650)


class AnalyticsSettingsPatch(_StrictSettingsModel):
    enabled: bool | None = None
    refresh_interval_minutes: int | None = Field(default=None, ge=5, le=10080)


class TrashSettingsPatch(_StrictSettingsModel):
    retention_hours: int | None = Field(default=None, ge=1, le=8760)


class RateLimitSettingsPatch(_StrictSettingsModel):
    rate: float | None = Field(default=None, gt=0, le=1000)
    capacity: int | None = Field(default=None, ge=1, le=10000)


class BrandingSettingsPatch(_StrictSettingsModel):
    attribution: str | None = None
    suggestion_caption: str | None = None


class OcrSettingsPatch(_StrictSettingsModel):
    enabled: bool | None = None
    languages: str | None = None


class WatermarkImageSettingsPatch(_StrictSettingsModel):
    path: str | None = None
    size_ratio: float | None = Field(default=None, gt=0, le=1)
    opacity: int | None = Field(default=None, ge=0, le=255)


class WatermarkVideoSettingsPatch(_StrictSettingsModel):
    path: str | None = None
    min_size_percent: int | None = Field(default=None, ge=1, le=99)
    max_size_percent: int | None = Field(default=None, ge=1, le=99)
    min_speed: int | None = Field(default=None, ge=1, le=5000)
    max_speed: int | None = Field(default=None, ge=1, le=5000)


class I18nSettingsPatch(_StrictSettingsModel):
    default: str | None = None


class ConfigSettingsUpdateRequest(_StrictSettingsModel):
    """Partial update payload for safe operational settings in ``config.ini``."""

    telegram: TelegramSettingsPatch | None = None
    chats: ChatsSettingsPatch | None = None
    bot: BotSettingsPatch | None = None
    schedule: ScheduleSettingsPatch | None = None
    filter: FilterSettingsPatch | None = None
    deduplication: DeduplicationSettingsPatch | None = None
    backlog: BacklogSettingsPatch | None = None
    analytics: AnalyticsSettingsPatch | None = None
    trash: TrashSettingsPatch | None = None
    rate_limit: RateLimitSettingsPatch | None = None
    branding: BrandingSettingsPatch | None = None
    ocr: OcrSettingsPatch | None = None
    watermark_image: WatermarkImageSettingsPatch | None = None
    watermark_video: WatermarkVideoSettingsPatch | None = None
    i18n: I18nSettingsPatch | None = None


def _is_https_only() -> bool:
    """Return whether session cookies should set the ``Secure`` flag."""

    if bool(getattr(CONFIG.web, "https_only", False)):
        return True
    return os.getenv("WEB_HTTPS_ONLY", "").strip().lower() in {"1", "true", "yes"}


def _is_pydoc_enabled() -> bool:
    """Return whether the administrative ``/pydoc`` endpoint is enabled."""

    if bool(getattr(CONFIG.web, "enable_pydoc", False)):
        return True
    return os.getenv("WEB_ENABLE_PYDOC", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def _check_session_secret_strength() -> None:
    """Warn at startup if the configured session secret is weak or placeholder."""

    secret = CONFIG.web.session_secret.get_secret_value()
    if not secret or secret == "change_me" or len(secret) < 32:
        logger.warning(
            "Web session_secret is weak or uses the default placeholder (length={}); "
            "configure a random secret of at least 32 characters.",
            len(secret),
        )


def _safe_redirect_target(target: str) -> str:
    """Return a safe redirect target limited to local application paths."""

    if not isinstance(target, str) or not target:
        return "/"
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in target):
        return "/"
    if "\\" in target or not target.startswith("/") or target.startswith("//"):
        return "/"
    parsed = urlparse(target)
    if parsed.scheme or parsed.netloc:
        return "/"
    if not parsed.path.startswith("/") or parsed.path.startswith("//"):
        return "/"
    return target


def _validate_origin(origin: str) -> str:
    """Validate that ``origin`` is within :data:`ALLOWED_ORIGINS`."""

    cleaned = origin.strip() if isinstance(origin, str) else ""
    if cleaned not in ALLOWED_ORIGINS:
        raise HTTPException(status_code=400, detail="Invalid origin")
    return cleaned


def _validate_media_path(
    path: str,
    *,
    allowed_prefixes: Sequence[str],
    detail: str = "Invalid media path",
) -> str:
    """Validate a MinIO object key against allowed prefixes and traversal rules."""

    if not isinstance(path, str) or not path:
        raise HTTPException(status_code=400, detail=detail)
    if "\\" in path or path.startswith("/") or any(ord(ch) < 32 for ch in path):
        raise HTTPException(status_code=400, detail=detail)
    parts = path.split("/")
    if len(parts) < 2 or any(part in {"", ".", ".."} for part in parts):
        raise HTTPException(status_code=400, detail=detail)
    if not path.startswith(tuple(allowed_prefixes)):
        raise HTTPException(status_code=400, detail=detail)
    return path


def _normalize_host_value(raw: str, *, scheme: str | None = None) -> str | None:
    """Normalize a Host/X-Forwarded-Host header value for comparison."""

    candidate = raw.split(",")[0].strip().lower()
    if not candidate or any(ch.isspace() for ch in candidate):
        return None
    parsed = urlparse(f"//{candidate}")
    if not parsed.hostname:
        return None
    try:
        port = parsed.port
    except ValueError:
        return None
    host = parsed.hostname.lower()
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    if port is None:
        return host
    if (scheme == "http" and port == 80) or (scheme == "https" and port == 443):
        return host
    if scheme is None and port in {80, 443}:
        return host
    return f"{host}:{port}"


def _extract_url_host(raw_url: str) -> str | None:
    """Extract normalized ``host[:port]`` from an Origin or Referer URL."""

    candidate = raw_url.strip()
    if not candidate or candidate.lower() == "null":
        return None
    parsed = urlparse(candidate)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.netloc or not parsed.hostname:
        return None
    return _normalize_host_value(parsed.netloc, scheme=scheme)


def _is_csrf_valid(request: Request) -> bool:
    """Validate CSRF protections for state-changing requests."""

    if request.method.upper() not in CSRF_PROTECTED_METHODS:
        return True

    sec_fetch_site = request.headers.get("sec-fetch-site", "").strip().lower()
    if sec_fetch_site == "cross-site":
        return False

    origin = request.headers.get("origin")
    referer = request.headers.get("referer")
    if origin is None and referer is None:
        return True

    forwarded_proto = (
        request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
        or None
    )
    request_scheme = forwarded_proto or request.url.scheme.lower()
    expected_hosts: set[str] = set()
    for header_name in ("host", "x-forwarded-host"):
        raw_host = request.headers.get(header_name)
        if not raw_host:
            continue
        for scheme_hint in (request_scheme, None):
            normalized = _normalize_host_value(raw_host, scheme=scheme_hint)
            if normalized:
                expected_hosts.add(normalized)

    if not expected_hosts:
        return False

    if origin is not None:
        origin_host = _extract_url_host(origin)
        if origin_host is None or origin_host not in expected_hosts:
            return False

    if referer is not None:
        referer_host = _extract_url_host(referer)
        if referer_host is None or referer_host not in expected_hosts:
            return False

    return True


def _set_session_username(request: Request, data: Mapping[str, object]) -> None:
    """Store or clear the session username based on ``data``."""

    username = data.get("username")
    if isinstance(username, str) and username.strip():
        request.session["username"] = username.strip()
    else:
        request.session.pop("username", None)


def _establish_admin_session(
    request: Request, user_id: int, data: Mapping[str, object]
) -> None:
    """Reset prior session auth data and establish a fresh admin session."""

    preserved_language = request.session.get("language")
    request.session.clear()
    if isinstance(preserved_language, str) and preserved_language in LANGUAGES:
        request.session["language"] = preserved_language
    request.session["user_id"] = user_id
    _set_session_username(request, data)


async def _consume_telegram_auth_hash(received_hash: str) -> bool:
    """Record ``received_hash`` as consumed in Valkey; return ``False`` on replay."""

    client = get_async_redis_client()
    replay_key = _redis_key("auth:used_hash", received_hash)
    consumed = await client.set(
        replay_key,
        "1",
        nx=True,
        ex=TELEGRAM_AUTH_MAX_AGE_SECONDS,
    )
    return bool(consumed)


def _get_request_language(request: Request) -> str:
    """Return the active language for ``request``."""

    language = getattr(request.state, "language", CONFIG.i18n.default)
    if isinstance(language, str):
        return language
    return CONFIG.i18n.default


def _session_payload(request: Request) -> dict[str, object]:
    """Return the authenticated session payload."""

    return {
        "user_id": request.session.get("user_id"),
        "username": request.session.get("username"),
        "language": _get_request_language(request),
        "languages": LANGUAGES,
        "default_language": CONFIG.i18n.default,
        "bot_username": CONFIG.bot.bot_username,
    }


def _normalize_paths(path: str | None, paths: Sequence[str]) -> list[str]:
    """Merge and deduplicate singular and plural path arguments preserving order."""

    merged: list[str] = []
    seen: set[str] = set()
    for candidate in (*paths, path):
        if not isinstance(candidate, str):
            continue
        cleaned = candidate.strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        merged.append(cleaned)
    return merged


def _is_background_request(request: Request) -> bool:
    """Return whether ``request`` expects a JSON background response."""

    return request.headers.get("X-Background-Request", "").lower() == "true"


def _is_spa_public_path(path: str) -> bool:
    """Return whether ``path`` is publicly accessible."""

    if path in SPA_PUBLIC_PATHS:
        return True
    return any(path.startswith(prefix) for prefix in SPA_PUBLIC_PREFIXES)


class AuthMiddleware(BaseHTTPMiddleware):
    """Session-based authentication and CSRF checks for dashboard requests."""

    async def dispatch(
        self, request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:  # type: ignore[override]
        lang = CONFIG.i18n.default
        if "session" in request.scope:
            stored_lang = request.session.get("language")
            if isinstance(stored_lang, str) and stored_lang in LANGUAGES:
                lang = stored_lang
        request.state.language = lang

        if not _is_csrf_valid(request):
            return JSONResponse(
                {"detail": "CSRF validation failed"},
                status_code=status.HTTP_403_FORBIDDEN,
            )

        path = request.url.path
        if request.method == "OPTIONS" or _is_spa_public_path(path):
            return await call_next(request)

        user_id = request.session.get("user_id")
        if user_id and user_id in (CONFIG.bot.admin_ids or []):
            return await call_next(request)

        if path.startswith("/api/"):
            return JSONResponse(
                {"detail": "Unauthorized"},
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        return RedirectResponse(url="/login", status_code=status.HTTP_303_SEE_OTHER)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    """Manage startup initialization and clean shutdown of background resources."""

    shutdown_event = asyncio.Event()
    _app.state.shutdown_event = shutdown_event
    _check_session_secret_strength()
    await stats.initialize()
    await job_manager.initialize()
    try:
        yield
    finally:
        shutdown_event.set()
        active_tasks = [
            task for task in list(job_manager._tasks.values()) if not task.done()
        ]
        for task in active_tasks:
            task.cancel()
        if active_tasks:
            await asyncio.gather(*active_tasks, return_exceptions=True)
        try:
            await bot.shutdown()
        except Exception:
            logger.exception("Failed to shut down Telegram bot cleanly")


def _get_shutdown_event(request: Request) -> asyncio.Event:
    """Return the active lifespan shutdown event for ``request``."""

    event = getattr(request.app.state, "shutdown_event", None)
    if isinstance(event, asyncio.Event):
        return event
    return asyncio.Event()


class _SSEAwareGZipMiddleware:
    """Compress HTTP responses with GZip while bypassing SSE streams."""

    def __init__(self, app: ASGIApp, minimum_size: int = 500) -> None:
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path") == "/api/stream":
            await self.app(scope, receive, send)
            return
        await self.gzip(scope, receive, send)


class _ImmutableStaticFiles(StaticFiles):
    """Serve content-hashed Vite bundles with long-lived immutable caching."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers.setdefault(
                "Cache-Control", "public, max-age=31536000, immutable"
            )
        return response


app = FastAPI(title="Telegram Autoposter Admin", lifespan=lifespan)
app.add_middleware(AuthMiddleware)
app.add_middleware(
    SessionMiddleware,
    secret_key=CONFIG.web.session_secret.get_secret_value(),
    https_only=_is_https_only(),
    same_site="lax",
)
app.add_middleware(_SSEAwareGZipMiddleware, minimum_size=500)

app.mount(
    "/assets",
    _ImmutableStaticFiles(directory=str(FRONTEND_DIST_DIR / "assets"), check_dir=False),
    name="frontend_assets",
)


@app.exception_handler(S3Error)
async def _handle_s3_error(_request: Request, exc: S3Error) -> JSONResponse:
    """Map S3/MinIO object errors to structured HTTP responses."""

    logger.error("Storage S3Error: {}", exc)
    if exc.code in {"NoSuchKey", "NoSuchObject", "NoSuchBucket"}:
        return JSONResponse(
            {"detail": "Media object not found"},
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return JSONResponse(
        {"detail": "Object storage error"},
        status_code=status.HTTP_502_BAD_GATEWAY,
    )


@app.exception_handler(MinioException)
async def _handle_minio_exception(
    _request: Request, exc: MinioException
) -> JSONResponse:
    """Map generic MinIO SDK exceptions to HTTP 502."""

    logger.error("Storage MinioException: {}", exc)
    return JSONResponse(
        {"detail": "Object storage unavailable"},
        status_code=status.HTTP_502_BAD_GATEWAY,
    )


@app.exception_handler(MinioError)
async def _handle_minio_error(_request: Request, exc: MinioError) -> JSONResponse:
    """Map MinioError helper failures to 404 or 502."""

    logger.error("MinioError: {}", exc)
    if "not found" in str(exc).lower():
        return JSONResponse(
            {"detail": "Media object not found"},
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return JSONResponse(
        {"detail": "Object storage operation failed"},
        status_code=status.HTTP_502_BAD_GATEWAY,
    )


@app.exception_handler(TelegramMediaError)
async def _handle_telegram_media_error(
    _request: Request, exc: TelegramMediaError
) -> JSONResponse:
    """Map Telegram media publishing failures to HTTP 502."""

    logger.error("TelegramMediaError: {}", exc)
    return JSONResponse(
        {"detail": "Telegram publishing failed"},
        status_code=status.HTTP_502_BAD_GATEWAY,
    )


@app.exception_handler(TelegramError)
async def _handle_telegram_error(_request: Request, exc: TelegramError) -> JSONResponse:
    """Map Telegram API errors to HTTP 502."""

    logger.error("TelegramError: {}", exc)
    return JSONResponse(
        {"detail": "Telegram API error"},
        status_code=status.HTTP_502_BAD_GATEWAY,
    )


@app.exception_handler(ValkeyError)
async def _handle_valkey_error(_request: Request, exc: ValkeyError) -> JSONResponse:
    """Map Valkey errors to HTTP 503."""

    logger.error("ValkeyError: {}", exc)
    return JSONResponse(
        {"detail": "State store unavailable"},
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
    )


bot = Bot(token=CONFIG.bot.bot_token.get_secret_value())
TARGET_CHANNELS = CONFIG.telegram.target_channels
QUIET_START = CONFIG.schedule.quiet_hours_start
QUIET_END = CONFIG.schedule.quiet_hours_end
ITEMS_PER_PAGE = 30
MANUAL_SCHEDULE_INTERVAL_SECONDS = 3600
EVENT_HISTORY_PAGE_SIZE = 50

BATCH_ITEM_PREFIXES = (
    f"{PHOTOS_PATH}/batch_",
    f"{VIDEOS_PATH}/batch_",
)
EDITABLE_MEDIA_PREFIXES = (
    f"{PHOTOS_PATH}/",
    f"{VIDEOS_PATH}/",
    f"{SCHEDULED_PATH}/",
    f"{TRASH_PATH}/{PHOTOS_PATH}/",
    f"{TRASH_PATH}/{VIDEOS_PATH}/",
)


def _is_batch_item(path: str) -> bool:
    """Return ``True`` when ``path`` belongs to the batch queue."""

    return path.startswith(BATCH_ITEM_PREFIXES)


def _optional_int(value: object) -> int | None:
    """Convert ``value`` to ``int`` when possible, else ``None``."""

    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            return None
    return None


def _optional_float(value: object) -> float | None:
    """Convert ``value`` to ``float`` when possible, else ``None``."""

    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value)
        except ValueError:
            return None
    return None


def _optional_str(value: object) -> str | None:
    """Return ``value`` if it is a ``str``, else ``None``."""

    return value if isinstance(value, str) else None


def _optional_bool(value: object) -> bool | None:
    """Convert ``value`` to ``bool`` when explicitly represented, else ``None``."""

    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"1", "true", "yes"}:
            return True
        if lowered in {"0", "false", "no"}:
            return False
    return None


def _resolve_include_attribution(meta: Mapping[str, object] | None) -> bool | None:
    """Resolve effective submitter attribution flag from submission metadata."""

    if not meta:
        return None
    explicit = _optional_bool(meta.get("include_attribution"))
    if explicit is not None:
        return explicit
    submitter = _extract_submitter(dict(meta))
    if submitter and submitter.get("is_suggestion"):
        return True
    return None


def _extract_submitter(meta: dict[str, object] | None) -> dict[str, object] | None:
    """Return structured submitter information for API consumers and logging."""

    if not meta:
        return None

    user_id = _optional_int(meta.get("user_id"))

    source = meta.get("source")
    admin_ids = tuple(CONFIG.bot.admin_ids or [])
    is_admin = bool(user_id is not None and user_id in admin_ids)
    submitter: dict[str, object] = {
        "is_admin": is_admin,
        "is_suggestion": user_id is not None,
    }
    if user_id is not None:
        submitter["user_id"] = user_id
    if source:
        submitter["source"] = source
    return submitter


def _paginate(
    total: int, page: int, per_page: int = ITEMS_PER_PAGE
) -> tuple[int, int, int]:
    """Return sanitized page number, total pages and offset."""

    total_pages = max(1, (total + per_page - 1) // per_page)
    page = max(1, min(page, total_pages))
    offset = (page - 1) * per_page
    return page, total_pages, offset


def _parse_iso_timestamp(value: object) -> str | None:
    """Normalize ``value`` into an ISO timestamp string when possible."""

    if isinstance(value, datetime.datetime):
        dt = value
    elif isinstance(value, str):
        try:
            dt = datetime.datetime.fromisoformat(value)
        except ValueError:
            return value
    else:
        return None

    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.isoformat()


def _media_kind(path: str, mime: str | None = None) -> str:
    """Return ``image`` or ``video`` based on object path and mime type."""

    guessed_mime = mime or mimetypes.guess_type(path)[0]
    if path.startswith(f"{VIDEOS_PATH}/") or path.startswith(
        f"{TRASH_PATH}/{VIDEOS_PATH}/"
    ):
        return "video"
    if path.startswith(f"{PHOTOS_PATH}/") or path.startswith(
        f"{TRASH_PATH}/{PHOTOS_PATH}/"
    ):
        return "image"
    if guessed_mime and guessed_mime.startswith("video/"):
        return "video"
    return "image"


def _group_payload(
    items: list[dict[str, object]],
    meta: dict[str, object] | None = None,
    *,
    trashed_at: str | None = None,
    expires_at: str | None = None,
) -> dict[str, object]:
    """Build a normalized media group payload."""

    first_caption = next(
        (
            item["caption"]
            for item in items
            if isinstance(item.get("caption"), str) and item["caption"]
        ),
        None,
    )
    first_source = next(
        (
            item["source"]
            for item in items
            if isinstance(item.get("source"), str) and item["source"]
        ),
        None,
    )
    group_include_attribution = _resolve_include_attribution(meta)
    if group_include_attribution is None:
        group_include_attribution = next(
            (
                item["include_attribution"]
                for item in items
                if isinstance(item.get("include_attribution"), bool)
            ),
            None,
        )
    payload: dict[str, object] = {
        "items": items,
        "count": len(items),
        "is_group": len(items) > 1,
        "caption": first_caption,
        "source": first_source,
        "submitter": _extract_submitter(meta),
        "include_attribution": group_include_attribution,
        "trashed_at": trashed_at,
        "expires_at": expires_at,
    }
    if meta:
        payload["group_id"] = meta.get("group_id")
    return payload


def _sanitize_posts_kind(value: str) -> str:
    """Return a supported posts media-kind filter."""

    if value in {"image", "video"}:
        return value
    return "all"


def _sanitize_posts_layout(value: str) -> str:
    """Return a supported posts layout filter."""

    if value in {"single", "group"}:
        return value
    return "all"


def _sanitize_posts_sort(value: str) -> str:
    """Return a supported sort order for posts and suggestions."""

    if value == "oldest":
        return "oldest"
    return "newest"


def _sanitize_posts_age(value: str) -> str:
    """Return a supported age-bucket filter for posts."""

    if value in {"24h", "7d", "30d", "older_30d"}:
        return value
    return "all"


def _parse_utc_datetime(value: object) -> datetime.datetime | None:
    """Parse an ISO timestamp string or datetime into an aware UTC datetime."""

    if isinstance(value, datetime.datetime):
        dt = value
    elif isinstance(value, str) and value.strip():
        try:
            dt = datetime.datetime.fromisoformat(value.strip())
        except ValueError:
            return None
    else:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


async def _stat_object_last_modified(path: str) -> datetime.datetime | None:
    """Return an object's ``last_modified`` UTC timestamp from MinIO stat."""

    try:
        stat = await storage.client.stat_object(
            bucket_name=BUCKET_MAIN, object_name=path
        )
    except Exception:
        return None
    return _parse_utc_datetime(getattr(stat, "last_modified", None))


def _resolve_group_timestamp(
    group: Mapping[str, object], group_items: Sequence[object]
) -> datetime.datetime | None:
    """Resolve the newest UTC timestamp for a post group."""

    for key in ("timestamp", "created_at", "last_modified"):
        parsed = _parse_utc_datetime(group.get(key))
        if parsed is not None:
            return parsed
    item_dates: list[datetime.datetime] = []
    for item in group_items:
        if not isinstance(item, Mapping):
            continue
        for key in ("timestamp", "created_at", "last_modified"):
            parsed = _parse_utc_datetime(item.get(key))
            if parsed is not None:
                item_dates.append(parsed)
                break
    return max(item_dates) if item_dates else None


def _normalize_posts_source(value: str) -> str | None:
    """Return a normalized exact-match source filter."""

    normalized = value.strip()
    if not normalized or normalized == "all":
        return None
    return normalized


def _group_matches_posts_filters(
    group: Mapping[str, object],
    *,
    query: str,
    kind: str,
    layout: str,
    source: str | None,
    age: str = "all",
) -> bool:
    """Return whether ``group`` matches the requested posts filters."""

    items = group.get("items")
    group_items = items if isinstance(items, list) else []

    if source and group.get("source") != source:
        return False

    is_group = bool(group.get("is_group"))
    if layout == "single" and is_group:
        return False
    if layout == "group" and not is_group:
        return False

    if kind != "all":
        if not any(
            isinstance(item, dict) and item.get("kind") == kind for item in group_items
        ):
            return False

    if age != "all":
        group_dt = _resolve_group_timestamp(group, group_items)
        if group_dt is None:
            return False
        now = now_utc()
        if age == "24h" and group_dt < now - datetime.timedelta(hours=24):
            return False
        if age == "7d" and group_dt < now - datetime.timedelta(days=7):
            return False
        if age == "30d" and group_dt < now - datetime.timedelta(days=30):
            return False
        if age == "older_30d" and group_dt >= now - datetime.timedelta(days=30):
            return False

    normalized_query = query.strip().casefold()
    if not normalized_query:
        return True

    group_search_text = group.get("_search_text")
    if isinstance(group_search_text, str) and group_search_text:
        return normalized_query in group_search_text

    haystacks: list[str] = []
    for candidate in (group.get("caption"), group.get("source")):
        if isinstance(candidate, str) and candidate:
            haystacks.append(candidate.casefold())
    for item in group_items:
        if not isinstance(item, dict):
            continue
        item_search_text = item.get("_search_text")
        if isinstance(item_search_text, str) and item_search_text:
            haystacks.append(item_search_text)
            continue
        for candidate in (item.get("caption"), item.get("name"), item.get("source")):
            if isinstance(candidate, str) and candidate:
                haystacks.append(candidate.casefold())

    return any(normalized_query in value for value in haystacks)


def _filter_posts_groups(
    groups: Sequence[dict[str, object]],
    *,
    query: str,
    kind: str,
    layout: str,
    source: str | None,
    age: str = "all",
) -> list[dict[str, object]]:
    """Return posts filtered by the dashboard controls."""

    return [
        group
        for group in groups
        if _group_matches_posts_filters(
            group,
            query=query,
            kind=kind,
            layout=layout,
            source=source,
            age=age,
        )
    ]


def _search_text_for_post(path: str, meta: Mapping[str, object] | None) -> str:
    """Return normalized searchable text for one post item."""

    stored = meta.get("search_text") if meta else None
    if isinstance(stored, str) and stored:
        return stored
    return build_submission_search_text(path, meta)


def _build_post_summary_item(
    path: str, meta: Mapping[str, object] | None
) -> dict[str, object]:
    """Build a lightweight item payload for filtering before URL generation."""

    mime, _ = mimetypes.guess_type(path)
    return {
        "path": path,
        "name": os.path.basename(path),
        "mime_type": mime,
        "kind": _media_kind(path, mime),
        "caption": meta.get("caption") if meta else None,
        "source": meta.get("source") if meta else None,
        "include_attribution": _resolve_include_attribution(meta),
        "timestamp": _parse_iso_timestamp(meta.get("timestamp") if meta else None),
        "group_id": meta.get("group_id") if meta else None,
        "_search_text": _search_text_for_post(path, meta),
    }


def _build_post_summary_group(
    items: list[dict[str, object]], meta: Mapping[str, object] | None = None
) -> dict[str, object]:
    """Build a lightweight group payload for filtering and pagination."""

    payload = _group_payload(items, dict(meta) if meta else None)
    timestamps = [
        value
        for item in items
        for value in [item.get("timestamp")]
        if isinstance(value, str) and value
    ]
    payload["timestamp"] = max(timestamps) if timestamps else None
    payload["_search_text"] = " ".join(
        value
        for item in items
        for value in [item.get("_search_text")]
        if isinstance(value, str) and value
    )
    return payload


def _post_group_sort_key(group: Mapping[str, object]) -> tuple[datetime.datetime, str]:
    """Return sorting key for one post group."""

    timestamp = group.get("timestamp")
    if isinstance(timestamp, str) and timestamp:
        try:
            parsed = datetime.datetime.fromisoformat(timestamp)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=UTC)
            return parsed, str(group.get("group_id") or "")
        except ValueError:
            pass
    return datetime.datetime.min.replace(tzinfo=UTC), str(group.get("group_id") or "")


def _sort_posts_groups(
    groups: Sequence[dict[str, object]], sort: str
) -> list[dict[str, object]]:
    """Return groups sorted by their submission timestamp."""

    reverse = sort != "oldest"
    return sorted(groups, key=_post_group_sort_key, reverse=reverse)


def _posts_cache_key() -> str:
    """Return the Valkey key used for serialized posts summary groups."""

    prefix = CONFIG.valkey.prefix
    return f"{prefix}:{POSTS_SUMMARY_CACHE_KEY}" if prefix else POSTS_SUMMARY_CACHE_KEY


def _posts_counts_cache_key() -> str:
    """Return the Valkey key storing lightweight post/suggestion counts."""

    prefix = CONFIG.valkey.prefix.strip(":")
    return (
        f"{prefix}:{POSTS_SUMMARY_COUNTS_CACHE_KEY}"
        if prefix
        else POSTS_SUMMARY_COUNTS_CACHE_KEY
    )


def _count_post_and_suggestion_groups(
    groups: Sequence[Mapping[str, object]],
) -> tuple[int, int]:
    """Return ``(posts_count, suggestions_count)`` for grouped summaries."""

    suggestions_count = sum(
        1
        for group in groups
        for submitter in [group.get("submitter")]
        if isinstance(submitter, dict) and submitter.get("is_suggestion")
    )
    posts_count = len(groups) - suggestions_count
    return posts_count, suggestions_count


async def _get_cached_posts_summary_groups() -> list[dict[str, object]] | None:
    """Return cached summary groups when available."""

    try:
        cache = get_async_redis_client()
        payload = await cache.get(_posts_cache_key())
        if not payload:
            return None
        parsed = json.loads(payload)
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
    except Exception:
        logger.exception("Failed to read cached posts summary groups")
    return None


async def _get_cached_post_and_suggestion_counts() -> tuple[int, int] | None:
    """Return cached ``(posts_count, suggestions_count)`` without parsing full groups."""

    try:
        cache = get_async_redis_client()
        payload = await cache.get(_posts_counts_cache_key())
        if not payload:
            return None
        parsed = json.loads(payload)
        if isinstance(parsed, dict):
            posts_count = parsed.get("posts_count")
            suggestions_count = parsed.get("suggestions_count")
            if isinstance(posts_count, int) and isinstance(suggestions_count, int):
                return posts_count, suggestions_count
    except Exception:
        logger.exception("Failed to read cached posts summary counts")
    return None


async def _store_cached_posts_summary_groups(
    groups: Sequence[dict[str, object]],
) -> None:
    """Persist summary groups and lightweight counts for reuse across requests."""

    posts_count, suggestions_count = _count_post_and_suggestion_groups(groups)
    counts_payload = json.dumps(
        {"posts_count": posts_count, "suggestions_count": suggestions_count},
        separators=(",", ":"),
    )
    try:
        cache = get_async_redis_client()
        await asyncio.gather(
            cache.setex(
                _posts_cache_key(),
                POSTS_SUMMARY_CACHE_TTL_SECONDS,
                json.dumps(groups, separators=(",", ":")),
            ),
            cache.setex(
                _posts_counts_cache_key(),
                POSTS_SUMMARY_CACHE_TTL_SECONDS,
                counts_payload,
            ),
        )
    except Exception:
        logger.exception("Failed to cache posts summary groups")


async def _invalidate_posts_summary_cache() -> None:
    """Clear cached summary groups and counts after queue mutations."""

    try:
        _POSTS_SUMMARY_INFLIGHT.pop(asyncio.get_running_loop(), None)
    except RuntimeError:
        pass
    try:
        cache = get_async_redis_client()
        try:
            await cache.delete(_posts_cache_key(), _posts_counts_cache_key())
        except TypeError:
            await asyncio.gather(
                cache.delete(_posts_cache_key()),
                cache.delete(_posts_counts_cache_key()),
            )
    except Exception:
        logger.exception("Failed to invalidate cached posts summary groups")


class _SummaryGroupBucket(TypedDict):
    items: list[dict[str, object]]
    meta: dict[str, object] | None


class _TrashSummaryGroupBucket(TypedDict):
    items: list[dict[str, object]]
    meta: dict[str, object] | None
    trashed_at: str | None
    expires_at: str | None


async def _rebuild_all_post_summary_groups() -> list[dict[str, object]]:
    """Rebuild processed post summary groups from storage and cache them."""

    objects = await _list_media("processed")
    meta_items = await _get_metas_for_paths(objects)
    posts: list[dict[str, object]] = []
    grouped: dict[str, _SummaryGroupBucket] = {}

    for path, meta in meta_items:
        item = _build_post_summary_item(path, meta)
        group_id = meta.get("group_id") if meta else None
        if group_id:
            bucket = grouped.setdefault(str(group_id), {"items": [], "meta": meta})
            bucket["items"].append(item)
        else:
            posts.append(_build_post_summary_group([item], meta))

    for bucket in grouped.values():
        posts.append(
            _build_post_summary_group(
                bucket["items"],
                bucket["meta"],
            )
        )

    await _store_cached_posts_summary_groups(posts)
    return posts


async def _collect_all_post_summary_groups() -> list[dict[str, object]]:
    """Collect all processed post groups with Valkey caching and single-flight coalescing."""

    cached = await _get_cached_posts_summary_groups()
    if cached is not None:
        return cached

    loop = asyncio.get_running_loop()
    inflight = _POSTS_SUMMARY_INFLIGHT.get(loop)
    if inflight is not None and not inflight.done():
        return await asyncio.shield(inflight)

    task = loop.create_task(_rebuild_all_post_summary_groups())
    _POSTS_SUMMARY_INFLIGHT[loop] = task
    try:
        return await asyncio.shield(task)
    finally:
        if _POSTS_SUMMARY_INFLIGHT.get(loop) is task:
            _POSTS_SUMMARY_INFLIGHT.pop(loop, None)


async def _get_post_and_suggestion_counts() -> tuple[int, int]:
    """Return ``(posts_count, suggestions_count)``, preferring the tiny Valkey counts key."""

    cached_counts = await _get_cached_post_and_suggestion_counts()
    if cached_counts is not None:
        return cached_counts
    groups = await _collect_all_post_summary_groups()
    return _count_post_and_suggestion_groups(groups)


async def _collect_post_summary_groups(
    only_suggestions: bool,
) -> list[dict[str, object]]:
    """Collect post groups without generating presigned URLs."""

    posts = await _collect_all_post_summary_groups()
    filtered: list[dict[str, object]] = []
    for post in posts:
        submitter = post.get("submitter")
        is_suggestion = bool(
            isinstance(submitter, dict) and submitter.get("is_suggestion")
        )
        if only_suggestions and not is_suggestion:
            continue
        if not only_suggestions and is_suggestion:
            continue
        filtered.append(post)
    return filtered


async def _list_poster_objects() -> set[str]:
    """Return all available ``posters/*.webp`` object keys in MinIO."""

    try:
        poster_paths = await storage.list_files(BUCKET_MAIN, prefix=f"{POSTERS_PATH}/")
    except Exception:
        logger.debug("Failed to list video posters from storage", exc_info=True)
        return set()
    return {path for path in poster_paths if isinstance(path, str)}


def _poster_url_for_item(
    path: str, kind: str, existing_posters: set[str]
) -> str | None:
    """Return ``/media/posters/<stem>.webp`` when ``path`` is a video with a poster."""

    if kind != "video":
        return None
    try:
        poster_key = video_poster_object_name(path)
    except ValueError:
        return None
    if poster_key in existing_posters:
        return f"/media/{poster_key}"
    return None


async def _hydrate_post_groups(
    groups: Sequence[dict[str, object]],
) -> list[dict[str, object]]:
    """Attach presigned URLs and video poster URLs to selected groups concurrently."""

    group_valid_items: list[list[dict[str, object]]] = []
    flat_paths: list[str] = []
    has_video = False
    for group in groups:
        raw_items = group.get("items")
        group_items = raw_items if isinstance(raw_items, list) else []
        valid_items = [
            item
            for item in group_items
            if isinstance(item, dict) and isinstance(item.get("path"), str)
        ]
        group_valid_items.append(valid_items)
        for item in valid_items:
            flat_paths.append(str(item["path"]))
            if item.get("kind") == "video":
                has_video = True

    if flat_paths:
        if has_video:
            flat_urls, existing_posters = await asyncio.gather(
                asyncio.gather(
                    *[storage.get_presigned_url(path) for path in flat_paths]
                ),
                _list_poster_objects(),
            )
        else:
            flat_urls = await asyncio.gather(
                *[storage.get_presigned_url(path) for path in flat_paths]
            )
            existing_posters = set()
    else:
        flat_urls = []
        existing_posters = set()

    hydrated_groups: list[dict[str, object]] = []
    url_cursor = 0
    for group, valid_items in zip(groups, group_valid_items):
        urls = flat_urls[url_cursor : url_cursor + len(valid_items)]
        url_cursor += len(valid_items)

        hydrated_items: list[dict[str, object]] = []
        for item, url in zip(valid_items, urls):
            if not url:
                continue
            item_kind = str(item["kind"])
            hydrated_item: dict[str, object] = {
                "path": item["path"],
                "name": item["name"],
                "url": url,
                "mime_type": item.get("mime_type"),
                "kind": item_kind,
                "caption": item.get("caption"),
                "source": item.get("source"),
                "group_id": item.get("group_id"),
                "include_attribution": item.get("include_attribution"),
            }
            if item_kind == "video":
                hydrated_item["poster_url"] = _poster_url_for_item(
                    str(item["path"]), item_kind, existing_posters
                )
            if "trashed_at" in item or "expires_at" in item:
                hydrated_item["trashed_at"] = item.get("trashed_at")
                hydrated_item["expires_at"] = item.get("expires_at")
            hydrated_items.append(hydrated_item)

        if not hydrated_items:
            continue

        hydrated_group: dict[str, object] = {
            "items": hydrated_items,
            "count": len(hydrated_items),
            "is_group": len(hydrated_items) > 1,
            "caption": group.get("caption"),
            "source": group.get("source"),
            "submitter": group.get("submitter"),
            "group_id": group.get("group_id"),
            "include_attribution": group.get("include_attribution"),
        }
        if "trashed_at" in group or "expires_at" in group:
            hydrated_group["trashed_at"] = group.get("trashed_at")
            hydrated_group["expires_at"] = group.get("expires_at")
        hydrated_groups.append(hydrated_group)
    return hydrated_groups


async def _get_metas_for_paths(
    paths: Sequence[str],
) -> list[tuple[str, dict[str, object] | None]]:
    """Fetch submission metadata for ``paths`` via pipelined bulk Valkey reads."""

    if not paths:
        return []
    bulk_fn = getattr(storage, "get_submission_metadata_bulk", None)
    if callable(bulk_fn) and "get_submission_metadata" not in vars(storage):
        basenames = [os.path.basename(path) for path in paths]
        bulk_results = await bulk_fn(basenames)
        return list(zip(paths, bulk_results))

    results: list[tuple[str, dict[str, object] | None]] = []
    for start in range(0, len(paths), METADATA_LOOKUP_BATCH_SIZE):
        batch = paths[start : start + METADATA_LOOKUP_BATCH_SIZE]
        batch_results = await asyncio.gather(
            *[storage.get_submission_metadata(os.path.basename(path)) for path in batch]
        )
        results.extend(zip(batch, batch_results))
    return results


async def _record_event(
    action: str,
    *,
    origin: str | None = None,
    request: Request | None = None,
    items: Sequence[tuple[str, dict[str, object] | None]] | None = None,
    extra: dict[str, object] | None = None,
) -> None:
    """Persist an admin action in the event history list."""

    entry: dict[str, object] = {
        "timestamp": now_utc().isoformat(),
        "action": action,
    }
    if origin:
        entry["origin"] = origin
    if request is not None:
        actor_id = request.session.get("user_id")
        if actor_id is not None:
            entry["actor_id"] = actor_id
        actor_username = request.session.get("username")
        if actor_username:
            entry["actor_username"] = actor_username
    if extra:
        entry["extra"] = extra

    event_items: list[dict[str, object]] = []
    for path, meta in items or []:
        event_item: dict[str, object] = {"path": path}
        event_item["media_type"] = "photo" if _media_kind(path) == "image" else "video"
        submitter = _extract_submitter(meta)
        if submitter:
            event_item["submitter"] = submitter
        event_items.append(event_item)
    if event_items:
        entry["items"] = event_items

    await add_event_history_entry(entry)


async def _list_media(
    prefix_type: str, *, offset: int = 0, limit: int | None = None
) -> list[str]:
    """Return a combined list of photo and video object paths."""

    if offset == 0 and limit is None:
        photos, videos = await asyncio.gather(
            storage.list_files(BUCKET_MAIN, prefix=f"{PHOTOS_PATH}/{prefix_type}_"),
            storage.list_files(BUCKET_MAIN, prefix=f"{VIDEOS_PATH}/{prefix_type}_"),
        )
        return [*photos, *videos]

    photos_count = await storage.count_files(
        BUCKET_MAIN, prefix=f"{PHOTOS_PATH}/{prefix_type}_"
    )
    objects: list[str] = []
    if offset < photos_count:
        photo_limit = None if limit is None else min(limit, photos_count - offset)
        objects += await storage.list_files(
            BUCKET_MAIN,
            prefix=f"{PHOTOS_PATH}/{prefix_type}_",
            offset=offset,
            limit=photo_limit,
        )
        video_offset = 0
        remaining = None if limit is None else limit - len(objects)
    else:
        video_offset = offset - photos_count
        remaining = None if limit is None else limit
    if remaining is None or remaining > 0:
        objects += await storage.list_files(
            BUCKET_MAIN,
            prefix=f"{VIDEOS_PATH}/{prefix_type}_",
            offset=video_offset,
            limit=remaining,
        )
    return objects


async def _list_trash_media(*, offset: int = 0, limit: int | None = None) -> list[str]:
    """Return trashed media paths for photos and videos."""

    if offset == 0 and limit is None:
        photos, videos = await asyncio.gather(
            storage.list_files(BUCKET_MAIN, prefix=f"{TRASH_PATH}/{PHOTOS_PATH}/"),
            storage.list_files(BUCKET_MAIN, prefix=f"{TRASH_PATH}/{VIDEOS_PATH}/"),
        )
        return [*photos, *videos]

    photos_count = await storage.count_files(
        BUCKET_MAIN, prefix=f"{TRASH_PATH}/{PHOTOS_PATH}/"
    )
    objects: list[str] = []
    if offset < photos_count:
        photo_limit = None if limit is None else min(limit, photos_count - offset)
        objects += await storage.list_files(
            BUCKET_MAIN,
            prefix=f"{TRASH_PATH}/{PHOTOS_PATH}/",
            offset=offset,
            limit=photo_limit,
        )
        video_offset = 0
        remaining = None if limit is None else limit - len(objects)
    else:
        video_offset = offset - photos_count
        remaining = None if limit is None else limit
    if remaining is None or remaining > 0:
        objects += await storage.list_files(
            BUCKET_MAIN,
            prefix=f"{TRASH_PATH}/{VIDEOS_PATH}/",
            offset=video_offset,
            limit=remaining,
        )
    return objects


def _group_summary_items(
    meta_items: Sequence[tuple[str, dict[str, object] | None]],
    *,
    include_trash_dates: bool = False,
) -> list[dict[str, object]]:
    """Group ``(path, meta)`` pairs by ``group_id`` before pagination/hydration."""

    posts: list[dict[str, object]] = []
    grouped: dict[str, _TrashSummaryGroupBucket] = {}
    for path, meta in meta_items:
        item = _build_post_summary_item(path, meta)
        trashed_at: str | None = None
        expires_at: str | None = None
        if include_trash_dates:
            trashed_at = _parse_iso_timestamp(meta.get("trashed_at") if meta else None)
            expires_at = _parse_iso_timestamp(
                meta.get("trash_expires_at") if meta else None
            )
            item["trashed_at"] = trashed_at
            item["expires_at"] = expires_at

        group_id = meta.get("group_id") if meta else None
        if group_id:
            bucket = grouped.setdefault(
                str(group_id),
                {
                    "items": [],
                    "meta": meta,
                    "trashed_at": trashed_at,
                    "expires_at": expires_at,
                },
            )
            bucket["items"].append(item)
            if include_trash_dates:
                if bucket["trashed_at"] is None and trashed_at is not None:
                    bucket["trashed_at"] = trashed_at
                if bucket["expires_at"] is None and expires_at is not None:
                    bucket["expires_at"] = expires_at
        else:
            payload = _group_payload(
                [item],
                meta,
                trashed_at=trashed_at,
                expires_at=expires_at,
            )
            if not include_trash_dates:
                payload.pop("trashed_at", None)
                payload.pop("expires_at", None)
            posts.append(payload)

    for bucket in grouped.values():
        payload = _group_payload(
            bucket["items"],
            bucket["meta"],
            trashed_at=bucket["trashed_at"],
            expires_at=bucket["expires_at"],
        )
        if not include_trash_dates:
            payload.pop("trashed_at", None)
            payload.pop("expires_at", None)
        posts.append(payload)
    return posts


async def _collect_batch_summary_groups() -> list[dict[str, object]]:
    """Collect all batch groups without generating presigned URLs."""

    objects = await _list_media("batch")
    meta_items = await _get_metas_for_paths(objects)
    return _group_summary_items(meta_items, include_trash_dates=False)


async def _collect_trash_summary_groups(
    *, purge: bool = True
) -> list[dict[str, object]]:
    """Collect all trashed groups without generating presigned URLs."""

    if purge:
        await purge_expired_trash()
    objects = await _list_trash_media()
    meta_items = await _get_metas_for_paths(objects)
    return _group_summary_items(meta_items, include_trash_dates=True)


async def _gather_batch(
    *, offset: int = 0, limit: int | None = None
) -> list[dict[str, object]]:
    """Collect grouped batch items for display or processing."""

    groups = await _collect_batch_summary_groups()
    selected = groups[offset : offset + limit] if limit is not None else groups[offset:]
    return await _hydrate_post_groups(selected)


async def _gather_trash(
    *, offset: int = 0, limit: int | None = None, purge: bool = True
) -> list[dict[str, object]]:
    """Collect grouped trashed posts for display."""

    groups = await _collect_trash_summary_groups(purge=purge)
    selected = groups[offset : offset + limit] if limit is not None else groups[offset:]
    return await _hydrate_post_groups(selected)


async def _get_batch_count() -> int:
    """Return the total number of groups currently in the batch."""

    return len(await _collect_batch_summary_groups())


async def _get_suggestions_count() -> int:
    """Count queued suggestion groups awaiting review."""

    return len(await _collect_post_summary_groups(True))


async def _get_posts_count() -> int:
    """Count processed post groups ready for publishing."""

    return len(await _collect_post_summary_groups(False))


async def _get_trash_count(*, purge: bool = True) -> int:
    """Return the number of groups currently in the trash."""

    return len(await _collect_trash_summary_groups(purge=purge))


def _normalize_event_entry(entry: Mapping[str, object]) -> dict[str, object]:
    """Normalize one raw Valkey event history entry into API format."""

    items: list[dict[str, object]] = []
    raw_items = entry.get("items")
    for item in raw_items if isinstance(raw_items, list) else []:
        if not isinstance(item, dict):
            continue
        path = item.get("path")
        if not isinstance(path, str):
            continue
        items.append(
            {
                "path": path,
                "name": os.path.basename(path),
                "media_type": item.get("media_type"),
                "submitter": item.get("submitter"),
            }
        )
    raw_extra = entry.get("extra")
    return {
        "timestamp": _parse_iso_timestamp(entry.get("timestamp")),
        "action": entry.get("action"),
        "origin": entry.get("origin"),
        "actor": entry.get("actor_username") or entry.get("actor_id"),
        "items": items,
        "extra": raw_extra if isinstance(raw_extra, dict) else {},
    }


def _event_matches_query(event: Mapping[str, object], normalized_query: str) -> bool:
    """Return whether normalized ``event`` matches ``normalized_query``."""

    parts: list[str] = []
    for field in ("action", "origin", "actor", "timestamp"):
        val = event.get(field)
        if val is not None and val != "":
            parts.append(str(val))
    raw_items = event.get("items")
    if isinstance(raw_items, list):
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            for key in ("name", "path", "media_type"):
                val = item.get(key)
                if isinstance(val, str) and val:
                    parts.append(val)
            submitter = item.get("submitter")
            if isinstance(submitter, dict):
                for key in ("source", "user_id"):
                    val = submitter.get(key)
                    if val is not None and val != "":
                        parts.append(str(val))
    extra = event.get("extra")
    if isinstance(extra, dict) and extra:
        parts.append(json.dumps(extra, ensure_ascii=False, default=str))

    return normalized_query in " ".join(parts).casefold()


async def _get_events_payload(
    *,
    page: int = 1,
    per_page: int = EVENT_HISTORY_PAGE_SIZE,
    q: str | None = None,
    origin: str | None = None,
) -> dict[str, object]:
    """Return normalized, optionally filtered administrative event history."""

    clamped_per_page = max(1, min(per_page, EVENT_HISTORY_LIMIT))
    total_stored = await get_event_history_count()
    fetch_limit = min(total_stored, EVENT_HISTORY_LIMIT) if total_stored > 0 else 0
    raw_history = (
        await get_event_history(offset=0, limit=fetch_limit) if fetch_limit > 0 else []
    )
    all_events = [_normalize_event_entry(entry) for entry in raw_history]
    origins = sorted(
        {
            event_origin
            for event in all_events
            for event_origin in [event.get("origin")]
            if isinstance(event_origin, str) and event_origin
        }
    )

    normalized_origin = origin.strip() if isinstance(origin, str) else ""
    if normalized_origin == "all":
        normalized_origin = ""
    normalized_query = q.strip().casefold() if isinstance(q, str) else ""

    filtered_events = all_events
    if normalized_origin:
        filtered_events = [
            event
            for event in filtered_events
            if event.get("origin") == normalized_origin
        ]
    if normalized_query:
        filtered_events = [
            event
            for event in filtered_events
            if _event_matches_query(event, normalized_query)
        ]

    count = len(filtered_events)
    page, total_pages, offset = _paginate(count, page, clamped_per_page)
    return {
        "items": filtered_events[offset : offset + clamped_per_page],
        "page": page,
        "per_page": clamped_per_page,
        "total_pages": total_pages,
        "total_items": count,
        "origins": origins,
    }


async def _get_queue_payload(
    *, page: int = 1, per_page: int = ITEMS_PER_PAGE
) -> dict[str, object]:
    """Return scheduled posts in a paginated API format."""

    count = await run_in_threadpool(get_scheduled_posts_count)
    page, total_pages, offset = _paginate(count, page, per_page)
    raw_posts = await run_in_threadpool(
        get_scheduled_posts, offset=offset, limit=per_page
    )
    paths = [path for path, _ in raw_posts]
    has_video = any(_media_kind(path) == "video" for path in paths)
    if paths:
        if has_video:
            urls, meta_pairs, existing_posters = await asyncio.gather(
                asyncio.gather(*[storage.get_presigned_url(path) for path in paths]),
                _get_metas_for_paths(paths),
                _list_poster_objects(),
            )
        else:
            urls, meta_pairs = await asyncio.gather(
                asyncio.gather(*[storage.get_presigned_url(path) for path in paths]),
                _get_metas_for_paths(paths),
            )
            existing_posters = set()
    else:
        urls, meta_pairs, existing_posters = [], [], set()
    items: list[dict[str, object]] = []
    for (path, ts), url, (_, meta) in zip(raw_posts, urls, meta_pairs):
        if not url:
            continue
        dt = datetime.datetime.fromtimestamp(ts, tz=UTC)
        item_kind = _media_kind(path)
        entry: dict[str, object] = {
            "path": path,
            "name": os.path.basename(path),
            "url": url,
            "mime_type": mimetypes.guess_type(path)[0],
            "kind": item_kind,
            "caption": meta.get("caption") if meta else None,
            "source": meta.get("source") if meta else None,
            "include_attribution": _resolve_include_attribution(meta),
            "scheduled_at": dt.isoformat(),
            "scheduled_ts": ts,
        }
        if item_kind == "video":
            entry["poster_url"] = _poster_url_for_item(
                path, item_kind, existing_posters
            )
        items.append(entry)

    return {
        "items": items,
        "page": page,
        "per_page": per_page,
        "total_pages": total_pages,
        "total_items": count,
    }


async def _get_stats_payload() -> dict[str, object]:
    """Return statistics and analytics payloads."""

    (
        (daily, total, perf, busiest, source_acceptance),
        (
            processing_histogram,
            daily_post_counts,
            activity_series,
            hourly_activity,
            schedule_health,
        ),
        (
            schedule_delay_distribution,
            batch_count,
            scheduled_count,
            telegram_channel_analytics,
        ),
    ) = await asyncio.gather(
        asyncio.gather(
            stats.get_daily_stats(reset_if_new_day=False),
            stats.get_total_stats(),
            stats.get_performance_metrics(),
            stats.get_busiest_hour(),
            stats.get_source_acceptance(),
        ),
        asyncio.gather(
            stats.get_processing_histogram(),
            stats.get_daily_post_counts(),
            stats.get_activity_series(),
            stats.get_hourly_activity(),
            stats.get_schedule_health(),
        ),
        asyncio.gather(
            stats.get_schedule_delay_distribution(),
            get_batch_count(),
            run_in_threadpool(get_scheduled_posts_count),
            get_cached_channel_analytics(),
        ),
    )
    approval_24h, approval_total, success_24h = await asyncio.gather(
        stats.get_approval_rate_24h(daily),
        stats.get_approval_rate_total(),
        stats.get_success_rate_24h(daily),
    )
    busiest_hour, busiest_count = busiest
    daily_errors = (
        int(daily["processing_errors"])
        + int(daily["storage_errors"])
        + int(daily["telegram_errors"])
    )
    total_errors = (
        total["processing_errors"] + total["storage_errors"] + total["telegram_errors"]
    )
    approved_today = int(daily["photos_approved"]) + int(daily["videos_approved"])
    rejected_today = int(daily["photos_rejected"]) + int(daily["videos_rejected"])
    published_today = int(daily.get("publish_events", 0))
    deliveries_today = int(daily.get("channel_deliveries", 0))
    decision_total = approved_today + rejected_today
    return {
        "daily": daily,
        "total": total,
        "performance": perf,
        "approval_24h": approval_24h,
        "approval_total": approval_total,
        "success_24h": success_24h,
        "busiest_hour": busiest_hour,
        "busiest_count": busiest_count,
        "daily_errors": daily_errors,
        "total_errors": total_errors,
        "source_acceptance": source_acceptance,
        "processing_histogram": processing_histogram,
        "daily_post_counts": daily_post_counts,
        "activity_series": activity_series,
        "hourly_activity": hourly_activity,
        "schedule_health": schedule_health,
        "schedule_delay_distribution": schedule_delay_distribution,
        "current_batch_count": batch_count,
        "current_scheduled_count": scheduled_count,
        "decision_total_24h": decision_total,
        "rejection_rate_24h": (rejected_today / decision_total * 100)
        if decision_total
        else 0.0,
        "error_rate_24h": (daily_errors / int(daily["media_received"]) * 100)
        if int(daily["media_received"])
        else 0.0,
        "publish_per_approval_24h": (published_today / approved_today * 100)
        if approved_today
        else 0.0,
        "deliveries_per_post_24h": (deliveries_today / published_today)
        if published_today
        else 0.0,
        "filtered_ads": int(
            daily.get("filtered_ads", total.get("filtered_ads", 0)) or 0
        ),
        "telegram_channel_analytics": telegram_channel_analytics,
    }


async def _get_dashboard_payload() -> dict[str, object]:
    """Return dashboard summary counts and recent activity."""

    (
        (posts_count, suggestions_count),
        batch_groups,
        trash_groups,
        (scheduled_count, next_items),
        daily,
        raw_recent_events,
    ) = await asyncio.gather(
        _get_post_and_suggestion_counts(),
        _collect_batch_summary_groups(),
        _collect_trash_summary_groups(purge=True),
        asyncio.gather(
            run_in_threadpool(get_scheduled_posts_count),
            run_in_threadpool(get_scheduled_posts, offset=0, limit=1),
        ),
        stats.get_daily_stats(reset_if_new_day=False),
        get_event_history(offset=0, limit=5),
    )
    next_scheduled: str | None = None
    if next_items:
        next_scheduled = datetime.datetime.fromtimestamp(
            next_items[0][1], tz=UTC
        ).isoformat()
    return {
        "suggestions_count": suggestions_count,
        "batch_count": len(batch_groups),
        "posts_count": posts_count,
        "trash_count": len(trash_groups),
        "scheduled_count": scheduled_count,
        "next_scheduled_at": next_scheduled,
        "daily": daily,
        "recent_events": [_normalize_event_entry(entry) for entry in raw_recent_events],
    }


async def _execute_action_for_paths(action: str, all_paths: Sequence[str]) -> list[str]:
    """Execute one moderation action on ``all_paths`` and return resulting paths."""

    result_paths: list[str] = []
    if action == "push":
        if len(all_paths) > 1:
            sent_paths = await _push_post_group(list(all_paths))
            if sent_paths == []:
                raise HTTPException(
                    status_code=404,
                    detail="No valid media files found to publish",
                )
        else:
            await _push_post(all_paths[0])
        return []
    if action == "schedule":
        for item_path in all_paths:
            scheduled_path = await _schedule_post(item_path)
            if isinstance(scheduled_path, str):
                result_paths.append(scheduled_path)
        return result_paths
    if action == "ok":
        for item_path in all_paths:
            batch_path = await _ok_post(item_path)
            if isinstance(batch_path, str):
                result_paths.append(batch_path)
        return result_paths
    if action == "notok":
        for item_path in all_paths:
            trash_path = await _notok_post(item_path)
            if isinstance(trash_path, str):
                result_paths.append(trash_path)
        return result_paths
    if action == "remove_batch":
        for item_path in all_paths:
            await _remove_batch(item_path)
        return []
    raise HTTPException(status_code=400, detail="Unsupported action")


async def _perform_action(
    request: Request,
    *,
    action: str,
    path: str | None,
    paths: Sequence[str],
    origin: str,
) -> dict[str, object]:
    """Execute one moderation action and return a JSON-friendly result."""

    validated_origin = _validate_origin(origin)
    if action not in {"push", "schedule", "ok", "notok", "remove_batch"}:
        raise HTTPException(status_code=400, detail="Unsupported action")

    all_paths = _normalize_paths(path, paths)
    if not all_paths:
        raise HTTPException(status_code=400, detail="No paths provided")

    metas = await _get_metas_for_paths(all_paths)
    try:
        result_paths = await _execute_action_for_paths(action, all_paths)
    finally:
        await _invalidate_posts_summary_cache()

    await _record_event(action, origin=validated_origin, request=request, items=metas)
    return {"status": "ok", "result_paths": result_paths}


async def _perform_bulk_actions(
    request: Request, payload: BulkActionRequest
) -> dict[str, object]:
    """Execute one moderation action independently across multiple media groups."""

    validated_origin = _validate_origin(payload.origin)
    if payload.action not in {"ok", "schedule", "notok", "push"}:
        raise HTTPException(status_code=400, detail="Unsupported bulk action")
    if not payload.groups:
        raise HTTPException(status_code=400, detail="No groups provided")
    if len(payload.groups) > MAX_BULK_ACTION_GROUPS:
        raise HTTPException(
            status_code=400,
            detail=f"Too many groups (maximum {MAX_BULK_ACTION_GROUPS})",
        )

    normalized_groups = [_normalize_paths(None, group) for group in payload.groups]
    if not any(normalized_groups):
        raise HTTPException(status_code=400, detail="No paths provided")

    processed = 0
    failed = 0
    result_groups: list[list[str]] = []
    event_items: list[tuple[str, dict[str, object] | None]] = []

    try:
        for group_paths in normalized_groups:
            if not group_paths:
                failed += 1
                continue
            group_metas = await _get_metas_for_paths(group_paths)
            try:
                group_result = await _execute_action_for_paths(
                    payload.action, group_paths
                )
            except Exception:
                logger.exception(
                    "Bulk action {} failed for group {}",
                    payload.action,
                    group_paths,
                )
                failed += 1
                continue
            processed += 1
            result_groups.append(group_result)
            event_items.extend(group_metas)
    finally:
        await _invalidate_posts_summary_cache()

    if event_items:
        await _record_event(
            f"bulk_{payload.action}",
            origin=validated_origin,
            request=request,
            items=event_items,
            extra={"processed": processed, "failed": failed},
        )

    if processed == 0 and failed > 0:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Bulk action failed for all groups",
        )

    return {
        "status": "ok",
        "processed": processed,
        "failed": failed,
        "result_groups": result_groups,
    }


def _batch_undo_destination(path: str) -> tuple[str, str]:
    """Validate a batch object path and return ``(source_path, restored_path)``."""

    validated = _validate_media_path(
        path,
        allowed_prefixes=BATCH_ITEM_PREFIXES,
        detail="Not a batch item",
    )
    if not _is_batch_item(validated):
        raise HTTPException(status_code=400, detail="Not a batch item")

    if validated.startswith(f"{PHOTOS_PATH}/batch_"):
        suffix = validated[len(f"{PHOTOS_PATH}/batch_") :]
        dest = f"{PHOTOS_PATH}/{suffix}"
    elif validated.startswith(f"{VIDEOS_PATH}/batch_"):
        suffix = validated[len(f"{VIDEOS_PATH}/batch_") :]
        dest = f"{VIDEOS_PATH}/{suffix}"
    else:
        raise HTTPException(status_code=400, detail="Not a batch item")

    _validate_media_path(
        dest,
        allowed_prefixes=(f"{PHOTOS_PATH}/", f"{VIDEOS_PATH}/"),
        detail="Not a batch item",
    )
    return validated, dest


async def _undo_batch_items(
    request: Request,
    *,
    path: str | None,
    paths: Sequence[str],
) -> dict[str, object]:
    """Move batch items back to processed media and migrate full metadata."""

    all_paths = _normalize_paths(path, paths)
    if not all_paths:
        raise HTTPException(status_code=400, detail="No paths provided")

    move_plan = [_batch_undo_destination(item_path) for item_path in all_paths]
    restored_paths: list[str] = []
    event_items: list[tuple[str, dict[str, object] | None]] = []

    try:
        for src, dest in move_plan:
            if not await storage.file_exists(src, BUCKET_MAIN):
                raise HTTPException(status_code=404, detail="Batch item not found")

            meta = await storage.get_submission_metadata(src)
            review = await storage.get_review_message(src)
            moved = await storage.move_file(src, dest, BUCKET_MAIN)
            if not moved:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Failed to restore batch item",
                )

            if meta:
                media_type = str(
                    meta.get("media_type")
                    or ("photo" if _media_kind(dest) == "image" else "video")
                )
                await storage.store_submission_metadata(
                    dest,
                    user_id=_optional_int(meta.get("user_id")),
                    chat_id=_optional_int(meta.get("chat_id")),
                    media_type=media_type,
                    message_id=_optional_int(meta.get("message_id")),
                    media_hash=_optional_str(meta.get("hash")),
                    group_id=_optional_str(meta.get("group_id")),
                    caption=_optional_str(meta.get("caption")),
                    source=_optional_str(meta.get("source")),
                    ocr_text=_optional_str(meta.get("ocr_text")),
                    ocr_status=_optional_str(meta.get("ocr_status")),
                    ocr_error=_optional_str(meta.get("ocr_error")),
                    ocr_checked_at=_optional_str(meta.get("ocr_checked_at")),
                    ocr_duration_seconds=_optional_float(
                        meta.get("ocr_duration_seconds")
                    ),
                    ocr_languages=_optional_str(meta.get("ocr_languages")),
                    include_attribution=_optional_bool(meta.get("include_attribution")),
                )
                extra_updates: dict[str, object] = {}
                if meta.get("timestamp"):
                    extra_updates["timestamp"] = meta["timestamp"]
                if meta.get("notified"):
                    extra_updates["notified"] = True
                if extra_updates:
                    await storage.update_submission_metadata(dest, **extra_updates)

            if review:
                await storage.store_review_message(dest, review[0], review[1])

            await storage.delete_submission_metadata(src)
            await decrement_batch_count(1)
            restored_paths.append(dest)
            event_items.append((dest, meta))
    finally:
        await _invalidate_posts_summary_cache()

    await _record_event(
        "undo_batch",
        origin="batch",
        request=request,
        items=event_items,
    )
    return {"status": "ok", "restored_paths": restored_paths}


async def _update_media_caption(
    request: Request, payload: MediaCaptionRequest
) -> dict[str, object]:
    """Update stored caption and/or submitter attribution flag for media item(s)."""

    all_paths = _normalize_paths(payload.path, payload.paths)
    if not all_paths:
        raise HTTPException(status_code=400, detail="No paths provided")

    validated_paths = [
        _validate_media_path(
            item_path,
            allowed_prefixes=EDITABLE_MEDIA_PREFIXES,
            detail="Invalid media path",
        )
        for item_path in all_paths
    ]

    caption_provided = "caption" in payload.model_fields_set
    normalized_caption: str | None = None
    if caption_provided and payload.caption is not None:
        stripped = payload.caption.strip()
        if len(stripped) > MAX_CAPTION_LENGTH:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Caption exceeds maximum length of {MAX_CAPTION_LENGTH} characters"
                ),
            )
        normalized_caption = stripped if stripped else None

    update_fields: dict[str, object | None] = {}
    if caption_provided:
        update_fields["caption"] = normalized_caption
    if payload.include_attribution is not None:
        update_fields["include_attribution"] = payload.include_attribution

    updated_metas: list[tuple[str, dict[str, object] | None]] = []
    try:
        for item_path in validated_paths:
            if update_fields:
                updated_meta = await storage.update_submission_metadata(
                    item_path, **update_fields
                )
            else:
                updated_meta = await storage.get_submission_metadata(item_path) or {}
            updated_metas.append((item_path, updated_meta))
    finally:
        await _invalidate_posts_summary_cache()

    first_meta = updated_metas[0][1] if updated_metas else None
    resolved_caption = (
        normalized_caption
        if caption_provided
        else (
            _optional_str(first_meta.get("caption"))
            if isinstance(first_meta, Mapping)
            else None
        )
    )
    resolved_include_attribution = (
        payload.include_attribution
        if payload.include_attribution is not None
        else _resolve_include_attribution(first_meta)
    )

    await _record_event(
        "edit_caption",
        origin="posts",
        request=request,
        items=updated_metas,
        extra={
            "caption": resolved_caption,
            "include_attribution": resolved_include_attribution,
        },
    )
    return {
        "status": "ok",
        "caption": resolved_caption,
        "include_attribution": resolved_include_attribution,
    }


async def _get_stream_snapshot() -> dict[str, object]:
    """Build a lightweight counts snapshot for SSE live updates."""

    (
        (posts_count, suggestions_count),
        batch_count,
        trash_count,
        scheduled_count,
        latest_events,
    ) = await asyncio.gather(
        _get_post_and_suggestion_counts(),
        get_batch_count(),
        get_trashed_posts_count(),
        run_in_threadpool(get_scheduled_posts_count),
        get_event_history(offset=0, limit=1),
    )
    latest_event_ts = (
        _parse_iso_timestamp(latest_events[0].get("timestamp"))
        if latest_events
        else None
    )
    return {
        "suggestions_count": suggestions_count,
        "posts_count": posts_count,
        "batch_count": batch_count,
        "scheduled_count": scheduled_count,
        "trash_count": trash_count,
        "latest_event_ts": latest_event_ts,
    }


async def _event_stream_generator(
    request: Request,
    *,
    once: bool = False,
    poll_interval: float | None = None,
    heartbeat_interval: float | None = None,
) -> AsyncIterator[str]:
    """Yield SSE ``snapshot`` events on changes and periodic heartbeat comments."""

    interval = (
        SSE_POLL_INTERVAL_SECONDS if poll_interval is None else max(0.01, poll_interval)
    )
    heartbeat = (
        SSE_HEARTBEAT_INTERVAL_SECONDS
        if heartbeat_interval is None
        else max(0.01, heartbeat_interval)
    )
    shutdown_event = _get_shutdown_event(request)

    try:
        snapshot = await _get_stream_snapshot()
        last_payload = json.dumps(snapshot, separators=(",", ":"), sort_keys=True)
        last_emit_at = time.monotonic()
        yield f"event: snapshot\ndata: {last_payload}\n\n"
        if once:
            return

        while not shutdown_event.is_set():
            if await request.is_disconnected():
                return

            try:
                await asyncio.wait_for(shutdown_event.wait(), timeout=interval)
                return
            except asyncio.TimeoutError:
                pass

            if shutdown_event.is_set() or await request.is_disconnected():
                return

            try:
                next_snapshot = await _get_stream_snapshot()
            except Exception:
                logger.exception("Failed to build SSE snapshot")
                next_snapshot = None

            now = time.monotonic()
            if next_snapshot is not None:
                encoded = json.dumps(
                    next_snapshot, separators=(",", ":"), sort_keys=True
                )
                if encoded != last_payload:
                    last_payload = encoded
                    last_emit_at = now
                    yield f"event: snapshot\ndata: {encoded}\n\n"
                    continue

            if now - last_emit_at >= heartbeat:
                last_emit_at = now
                yield ": ping\n\n"
    except asyncio.CancelledError:
        return


async def _send_batch_now(request: Request) -> dict[str, object]:
    """Send all batch items to Telegram."""

    posts = await _gather_batch()
    if not posts:
        return {"status": "ok", "processed_groups": 0}

    all_paths = _normalize_paths(
        None,
        [
            item["path"]
            for post in posts
            for post_items in [post.get("items")]
            if isinstance(post_items, list)
            for item in post_items
            if isinstance(item, dict) and isinstance(item.get("path"), str)
        ],
    )
    if not all_paths:
        return {"status": "ok", "processed_groups": 0}

    event_items = await _get_metas_for_paths(all_paths)
    meta_by_path = dict(event_items)
    sent_paths: list[str] = []
    processed_groups = 0
    failed_groups = 0

    try:
        for start in range(0, len(all_paths), 10):
            paths = all_paths[start : start + 10]
            try:
                result = await _push_post_group(paths)
                chunk_sent = list(result) if isinstance(result, list) else list(paths)
                if not chunk_sent:
                    failed_groups += 1
                    continue
                await stats.record_batch_sent(1)
                processed_groups += 1
                sent_paths.extend(chunk_sent)
            except Exception:
                logger.exception("Failed to send batch group")
                failed_groups += 1
    finally:
        await _invalidate_posts_summary_cache()

    sent_event_items = [
        (item_path, meta_by_path.get(item_path))
        for item_path in sent_paths
        if item_path in meta_by_path
    ]
    if sent_event_items:
        await _record_event(
            "batch_send",
            origin="batch",
            request=request,
            items=sent_event_items,
        )

    if processed_groups == 0 and failed_groups > 0:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to send batch items",
        )
    if failed_groups > 0:
        return {
            "status": "partial",
            "processed_groups": processed_groups,
            "failed_groups": failed_groups,
        }
    return {"status": "ok", "processed_groups": processed_groups}


async def _manual_schedule_batch(
    request: Request,
    *,
    scheduled_at: str,
    path: str | None,
    paths: Sequence[str],
    origin: str,
) -> dict[str, object]:
    """Schedule batch items starting at a manually provided time."""

    validated_origin = _validate_origin(origin)
    all_paths = _normalize_paths(path, paths)
    if not all_paths:
        return {"status": "ok", "scheduled": 0}

    try:
        base_ts = parse_to_utc_timestamp(scheduled_at)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid_datetime") from exc

    next_ts = base_ts
    metas = await _get_metas_for_paths(all_paths)
    try:
        for item_path, _meta in metas:
            await _schedule_post_at(item_path, next_ts)
            next_ts += MANUAL_SCHEDULE_INTERVAL_SECONDS
    finally:
        await _invalidate_posts_summary_cache()

    if metas:
        await _record_event(
            "manual_schedule",
            origin=validated_origin,
            request=request,
            items=metas,
            extra={"scheduled_at": scheduled_at},
        )

    return {"status": "ok", "scheduled": len(all_paths)}


async def _schedule_queue_item(path: str, scheduled_at: str) -> dict[str, object]:
    """Update the scheduled time for a queued post."""

    validated_path = _validate_media_path(
        path,
        allowed_prefixes=(f"{SCHEDULED_PATH}/",),
        detail="Invalid scheduled path",
    )
    try:
        ts = parse_to_utc_timestamp(scheduled_at)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid_datetime") from exc
    if not await storage.file_exists(validated_path, BUCKET_MAIN):
        raise HTTPException(status_code=404, detail="Scheduled item not found")
    existing_ts = await run_in_threadpool(get_scheduled_time, validated_path)
    await run_in_threadpool(add_scheduled_post, ts, validated_path)
    await stats.record_scheduled(ts, is_reschedule=existing_ts is not None)
    return {"status": "ok"}


def _processed_path_for_scheduled_item(path: str) -> str:
    """Return the processed-media path that should receive a scheduled item."""

    file_name = os.path.basename(path)
    kind = _media_kind(path)
    prefix = VIDEOS_PATH if kind == "video" else PHOTOS_PATH
    return f"{prefix}/{file_name}"


async def _unschedule_queue_item(path: str) -> dict[str, object]:
    """Move a scheduled post back to processed media and remove its schedule."""

    validated_path = _validate_media_path(
        path,
        allowed_prefixes=(f"{SCHEDULED_PATH}/",),
        detail="Invalid scheduled path",
    )
    destination_path = _processed_path_for_scheduled_item(validated_path)
    try:
        if await storage.file_exists(validated_path, BUCKET_MAIN):
            moved = await storage.move_file(
                validated_path, destination_path, BUCKET_MAIN
            )
            if not moved:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Failed to move scheduled item back to media queue",
                )
            if _is_batch_item(destination_path):
                await increment_batch_count()

        await run_in_threadpool(remove_scheduled_post, validated_path)
        await stats.record_unscheduled()
    finally:
        await _invalidate_posts_summary_cache()
    return {"status": "ok", "path": destination_path}


async def _restore_trash_items(
    path: str | None, paths: Sequence[str]
) -> dict[str, object]:
    """Restore one or more trashed posts."""

    all_paths = _normalize_paths(path, paths)
    if not all_paths:
        raise HTTPException(status_code=400, detail="No paths provided")
    restored = 0
    try:
        for item in all_paths:
            try:
                restored_path = await restore_from_trash(item)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except RuntimeError as exc:
                status_code = 404 if "not found" in str(exc).lower() else 502
                raise HTTPException(status_code=status_code, detail=str(exc)) from exc
            if _is_batch_item(restored_path):
                await increment_batch_count()
            restored += 1
    finally:
        await _invalidate_posts_summary_cache()
    return {"status": "ok", "restored": restored}


async def _delete_trash_items(
    path: str | None, paths: Sequence[str]
) -> dict[str, object]:
    """Permanently delete one or more trashed posts."""

    all_paths = _normalize_paths(path, paths)
    if not all_paths:
        raise HTTPException(status_code=400, detail="No paths provided")
    for item in all_paths:
        try:
            await delete_from_trash(item)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            status_code = 404 if "not found" in str(exc).lower() else 502
            raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    return {"status": "ok", "deleted": len(all_paths)}


async def _reset_events_history(request: Request) -> dict[str, object]:
    """Clear the stored administrative event history."""

    await clear_event_history()
    logger.info("Event history reset by user {}", request.session.get("user_id"))
    return {"status": "ok"}


async def _reset_stats_data(request: Request) -> dict[str, object]:
    """Reset daily statistics and persist the change."""

    message = await stats.reset_daily_stats()
    await stats.force_save()
    await _record_event(
        "stats_reset",
        origin="stats",
        request=request,
        extra={"detail": message},
    )
    return {"status": "ok", "message": message}


async def _reset_leaderboard_data(request: Request) -> dict[str, object]:
    """Clear leaderboard statistics and persist the change."""

    message = await stats.reset_leaderboard()
    await stats.force_save()
    await _record_event(
        "leaderboard_reset",
        origin="leaderboard",
        request=request,
        extra={"detail": message},
    )
    return {"status": "ok", "message": message}


async def _try_edit_review_caption(
    file_name: str,
    caption: str,
    *,
    review: tuple[int, int] | None = None,
) -> None:
    """Best-effort update of the Telegram review message caption."""

    target_review = (
        review if review is not None else await storage.get_review_message(file_name)
    )
    if not target_review:
        return
    chat_id, message_id = target_review
    try:
        await bot.edit_message_caption(
            chat_id=chat_id,
            message_id=message_id,
            caption=caption,
            reply_markup=None,
        )
    except TelegramError as exc:
        logger.warning(
            "Failed to edit review message caption for {} ({}/{}): {}",
            file_name,
            chat_id,
            message_id,
            exc,
        )


def _safe_file_size(temp_path: str | None) -> int:
    """Return file size in bytes, or ``0`` if ``temp_path`` is missing/unreadable."""

    if not temp_path:
        return 0
    try:
        return os.path.getsize(temp_path)
    except OSError:
        return 0


async def _push_post(path: str) -> None:
    """Publish a single media item and clean up storage."""

    validated_path = _validate_media_path(
        path,
        allowed_prefixes=(
            f"{PHOTOS_PATH}/",
            f"{VIDEOS_PATH}/",
            f"{SCHEDULED_PATH}/",
        ),
    )
    file_name = os.path.basename(validated_path)
    media_type = "photo" if _media_kind(validated_path) == "image" else "video"
    scheduled_ts = await run_in_threadpool(get_scheduled_time, validated_path)
    caption = ""
    meta = await storage.get_submission_metadata(file_name)
    if meta and meta.get("user_id") and _resolve_include_attribution(meta) is not False:
        caption = CONFIG.branding.suggestion_caption or SUGGESTION_CAPTION

    temp_path, _ = await download_from_minio(validated_path, BUCKET_MAIN)
    size = _safe_file_size(temp_path)

    if temp_path is None or size == 0:
        logger.warning("Downloaded file appears empty, retrying: {}", validated_path)
        cleanup_temp_file(temp_path)
        temp_path, _ = await download_from_minio(validated_path, BUCKET_MAIN)
        size = _safe_file_size(temp_path)
        if temp_path is None or size == 0:
            logger.error("Skipping empty file after retry: {}", validated_path)
            cleanup_temp_file(temp_path)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Downloaded media file is empty or unavailable",
            )

    item: dict[str, object] = {
        "file_name": file_name,
        "media_type": media_type,
        "temp_path": temp_path,
        "meta": meta,
        "path": validated_path,
    }
    try:
        await send_media_to_telegram(
            bot,
            TARGET_CHANNELS,
            temp_path,
            caption=caption or None,
            supports_streaming=media_type == "video",
        )
        await stats.record_post_published(
            len(TARGET_CHANNELS),
            scheduled_for=scheduled_ts,
        )
        await _finalize_post(item, len(TARGET_CHANNELS))
    finally:
        cleanup_temp_file(temp_path)


async def _push_post_group(paths: list[str]) -> list[str]:
    """Publish a group of media items in a single post and return sent paths."""

    validated_paths = [
        _validate_media_path(
            item_path,
            allowed_prefixes=(
                f"{PHOTOS_PATH}/",
                f"{VIDEOS_PATH}/",
                f"{SCHEDULED_PATH}/",
            ),
        )
        for item_path in paths
    ]
    items, caption = await prepare_group_items(validated_paths)
    if not items:
        logger.warning(
            "No non-empty media items prepared for group push: {}", validated_paths
        )
        return []
    if caption and any(
        _resolve_include_attribution(item.get("meta")) is False
        for item in items
        if isinstance(item.get("meta"), Mapping)
    ):
        caption = ""

    scheduled_values = await asyncio.gather(
        *[run_in_threadpool(get_scheduled_time, path) for path in validated_paths]
    )
    scheduled_ts = min(
        (value for value in scheduled_values if value is not None),
        default=None,
    )
    try:
        await send_group_media(bot, TARGET_CHANNELS, items, caption)
        await stats.record_post_published(
            len(TARGET_CHANNELS),
            scheduled_for=scheduled_ts,
        )
        for item in items:
            await _finalize_post(item, len(TARGET_CHANNELS))
        return [str(item["path"]) for item in items]
    finally:
        for item in items:
            file_obj = item["file_obj"]
            temp_path = item["temp_path"]
            file_obj.close()
            cleanup_temp_file(temp_path)


async def _finalize_post(item: dict[str, object], dest_count: int) -> None:
    """Remove temporary files and update statistics after publishing."""

    file_name = str(item["file_name"])
    media_type = str(item["media_type"])
    temp_path = item.get("temp_path")
    meta = item.get("meta")
    path = str(item["path"])

    review = await storage.get_review_message(file_name)
    await storage.delete_file(path, BUCKET_MAIN)
    if _is_batch_item(path):
        await decrement_batch_count(1)
    if path.startswith(f"{SCHEDULED_PATH}/"):
        await run_in_threadpool(remove_scheduled_post, path)

    if meta and isinstance(meta, dict) and meta.get("hash"):
        await run_in_threadpool(add_approved_hash, str(meta["hash"]))
    elif isinstance(temp_path, str) and temp_path:
        hash_fn = (
            calculate_image_hash if media_type == "photo" else calculate_video_hash
        )
        media_hash = await run_in_threadpool(hash_fn, temp_path)
        if media_hash:
            await run_in_threadpool(add_approved_hash, media_hash)

    await stats.record_approved(
        media_type,
        filename=file_name,
        source=meta.get("source") if isinstance(meta, dict) else None,
    )

    await _try_edit_review_caption(
        file_name,
        f"Post approved with media {file_name}!",
        review=review,
    )


async def _schedule_post_at(path: str, scheduled_ts: int) -> str:
    """Move a processed post into the scheduled queue at ``scheduled_ts``."""

    validated_path = _validate_media_path(
        path,
        allowed_prefixes=(f"{PHOTOS_PATH}/", f"{VIDEOS_PATH}/"),
        detail="Invalid media path for scheduling",
    )
    if not await storage.file_exists(validated_path, BUCKET_MAIN):
        raise HTTPException(status_code=404, detail="Media file not found")

    file_name = os.path.basename(validated_path)
    new_object_name = f"{SCHEDULED_PATH}/{file_name}"
    moved = await storage.move_file(validated_path, new_object_name, BUCKET_MAIN)
    if not moved:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to move media to schedule",
        )
    await run_in_threadpool(add_scheduled_post, scheduled_ts, new_object_name)
    await stats.record_scheduled(scheduled_ts)
    if _is_batch_item(validated_path):
        await decrement_batch_count(1)
    scheduled_dt = datetime.datetime.fromtimestamp(scheduled_ts, tz=UTC)
    await _try_edit_review_caption(
        file_name,
        f"Post scheduled for {scheduled_dt.isoformat()}!",
    )
    return new_object_name


async def _schedule_post(path: str) -> str:
    """Move a processed post into the next available scheduled slot."""

    scheduled_posts = await run_in_threadpool(get_scheduled_posts)
    sched_cfg = getattr(get_config(), "schedule", None)
    interval_minutes = int(getattr(sched_cfg, "interval_minutes", 60) or 60)
    jitter_minutes = int(getattr(sched_cfg, "jitter_minutes", 0) or 0)
    next_slot = find_next_available_slot(
        now_utc(),
        scheduled_posts,
        QUIET_START,
        QUIET_END,
        interval_minutes=interval_minutes,
        jitter_minutes=jitter_minutes,
    )
    return await _schedule_post_at(path, int(next_slot.timestamp()))


async def _ok_post(path: str) -> str:
    """Move a processed post into the batch queue preserving full metadata."""

    validated_path = _validate_media_path(
        path,
        allowed_prefixes=(f"{PHOTOS_PATH}/", f"{VIDEOS_PATH}/"),
        detail="Invalid media path for batch",
    )
    if _is_batch_item(validated_path):
        raise HTTPException(status_code=400, detail="Item is already in batch")

    file_name = os.path.basename(validated_path)
    meta = await storage.get_submission_metadata(file_name)
    review = await storage.get_review_message(file_name)
    media_type = "photo" if _media_kind(validated_path) == "image" else "video"
    temp_path, _ = await download_from_minio(validated_path, BUCKET_MAIN)
    if not temp_path:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to download media for batch",
        )
    try:
        batch_name = f"batch_{file_name}"
        prefix = PHOTOS_PATH if media_type == "photo" else VIDEOS_PATH
        dest_path = f"{prefix}/{batch_name}"
        uploaded = await storage.upload_file(
            temp_path,
            BUCKET_MAIN,
            dest_path,
            user_id=_optional_int(meta.get("user_id")) if meta else None,
            chat_id=_optional_int(meta.get("chat_id")) if meta else None,
            message_id=_optional_int(meta.get("message_id")) if meta else None,
            media_hash=_optional_str(meta.get("hash")) if meta else None,
            group_id=_optional_str(meta.get("group_id")) if meta else None,
            source=_optional_str(meta.get("source")) if meta else None,
        )
        if not uploaded:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to upload media to batch",
            )

        if meta:
            await storage.store_submission_metadata(
                dest_path,
                user_id=_optional_int(meta.get("user_id")),
                chat_id=_optional_int(meta.get("chat_id")),
                media_type=str(meta.get("media_type") or media_type),
                message_id=_optional_int(meta.get("message_id")),
                media_hash=_optional_str(meta.get("hash")),
                group_id=_optional_str(meta.get("group_id")),
                caption=_optional_str(meta.get("caption")),
                source=_optional_str(meta.get("source")),
                ocr_text=_optional_str(meta.get("ocr_text")),
                ocr_status=_optional_str(meta.get("ocr_status")),
                ocr_error=_optional_str(meta.get("ocr_error")),
                ocr_checked_at=_optional_str(meta.get("ocr_checked_at")),
                ocr_duration_seconds=_optional_float(meta.get("ocr_duration_seconds")),
                ocr_languages=_optional_str(meta.get("ocr_languages")),
                include_attribution=_optional_bool(meta.get("include_attribution")),
            )
            extra_updates: dict[str, object] = {}
            if meta.get("timestamp"):
                extra_updates["timestamp"] = meta["timestamp"]
            if meta.get("notified"):
                extra_updates["notified"] = True
            if extra_updates:
                await storage.update_submission_metadata(dest_path, **extra_updates)

        if review:
            await storage.store_review_message(dest_path, review[0], review[1])

        await storage.delete_file(validated_path, BUCKET_MAIN)
        count = await increment_batch_count()
        await stats.record_added_to_batch(media_type)
    finally:
        cleanup_temp_file(temp_path)

    await _try_edit_review_caption(
        file_name,
        f"Post added to batch! There are {count} posts in the batch.",
        review=review,
    )
    return dest_path


async def _notok_post(path: str) -> str:
    """Move a processed post into trash and record rejection metrics."""

    validated_path = _validate_media_path(
        path,
        allowed_prefixes=(f"{PHOTOS_PATH}/", f"{VIDEOS_PATH}/"),
        detail="Invalid media path",
    )
    file_name = os.path.basename(validated_path)
    media_type = "photo" if _media_kind(validated_path) == "image" else "video"
    meta = await storage.get_submission_metadata(file_name)
    review = await storage.get_review_message(file_name)
    try:
        moved_result: object = await move_to_trash(validated_path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        status_code = 404 if "not found" in str(exc).lower() else 502
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    trash_path = (
        moved_result[0]
        if isinstance(moved_result, tuple)
        and len(moved_result) > 0
        and isinstance(moved_result[0], str)
        else f"{TRASH_PATH}/{validated_path}"
    )
    if _is_batch_item(validated_path):
        await decrement_batch_count(1)
    await stats.record_rejected(
        media_type,
        filename=file_name,
        source=_optional_str(meta.get("source")) if meta else None,
    )
    await _try_edit_review_caption(
        file_name,
        f"Post rejected: {file_name}",
        review=review,
    )
    return trash_path


async def _remove_batch(path: str) -> None:
    """Remove a batch item and decrement batch counters."""

    validated_path = _validate_media_path(
        path,
        allowed_prefixes=BATCH_ITEM_PREFIXES,
        detail="Not a batch item",
    )
    if not await storage.file_exists(validated_path, BUCKET_MAIN):
        raise HTTPException(status_code=404, detail="Batch item not found")
    deleted = await storage.delete_file(validated_path, BUCKET_MAIN)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to remove batch item",
        )
    await decrement_batch_count(1)


def _serve_frontend_asset(filename: str, *, media_type: str | None = None) -> Response:
    """Serve a file from the frontend build directory."""

    asset_path = FRONTEND_DIST_DIR / filename
    if asset_path.exists():
        return FileResponse(asset_path, media_type=media_type)
    raise HTTPException(status_code=404, detail="Asset not found")


def _load_frontend_index() -> str | None:
    """Return cached ``FRONTEND_INDEX`` HTML, reloading only when mtime changes."""

    try:
        mtime_ns = FRONTEND_INDEX.stat().st_mtime_ns
    except OSError:
        _FRONTEND_INDEX_CACHE.pop(FRONTEND_INDEX, None)
        return None
    cached = _FRONTEND_INDEX_CACHE.get(FRONTEND_INDEX)
    if cached is not None and cached[0] == mtime_ns:
        return cached[1]
    content = FRONTEND_INDEX.read_text(encoding="utf-8")
    _FRONTEND_INDEX_CACHE[FRONTEND_INDEX] = (mtime_ns, content)
    return content


def _serialize_public_config_json() -> str:
    """Return HTML-safe JSON for inline ``<script>`` injection."""

    return (
        json.dumps(
            {
                "botUsername": CONFIG.bot.bot_username,
                "defaultLanguage": CONFIG.i18n.default,
            }
        )
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def _render_spa_shell() -> HTMLResponse:
    """Serve the compiled frontend shell or a development fallback."""

    serialized_config = _serialize_public_config_json()
    public_config = (
        f"<script>window.__TELEGRAM_AUTO_POSTER__ = {serialized_config};</script>"
    )
    html = _load_frontend_index()
    if html is not None:
        return HTMLResponse(
            html.replace("</head>", f"{public_config}</head>", 1),
            headers={"Cache-Control": "no-cache"},
        )

    return HTMLResponse(
        f"""
        <!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Telegram Autoposter Admin</title>
            {public_config}
          </head>
          <body>
            <div id="root">Frontend build missing. Run the frontend build first.</div>
          </body>
        </html>
        """.strip()
    )


def _parse_telegram_user_id(data: Mapping[str, object]) -> int | None:
    """Extract and validate an integer Telegram user ID from ``data``."""

    return _optional_int(data.get("id"))


def _sync_web_globals_from_config(cfg: Config) -> None:
    """Keep web module-level publishing/schedule globals synchronized with ``Config``."""

    global TARGET_CHANNELS, QUIET_START, QUIET_END
    TARGET_CHANNELS = list(cfg.telegram.target_channels)
    QUIET_START = cfg.schedule.quiet_hours_start
    QUIET_END = cfg.schedule.quiet_hours_end


def _normalize_string_tokens(values: Sequence[str]) -> list[str]:
    """Deduplicate and strip string identifiers while preserving order."""

    result: list[str] = []
    seen: set[str] = set()
    for raw in values:
        cleaned = str(raw).strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        result.append(cleaned)
    return result


def _is_secret_configured(secret: SecretStr | str | None) -> bool:
    if secret is None:
        return False
    value = secret.get_secret_value() if isinstance(secret, SecretStr) else secret
    cleaned = value.strip()
    return bool(cleaned and cleaned != "change_me")


def _serialize_editable_config(cfg: Config) -> dict[str, object]:
    """Serialize safe editable config sections without exposing secrets."""

    sched = getattr(cfg, "schedule", None)
    filt = getattr(cfg, "filter", None)
    dedup = getattr(cfg, "deduplication", None)
    backlog = getattr(cfg, "backlog", None)

    return {
        "telegram": {
            "target_channels": list(cfg.telegram.target_channels),
        },
        "chats": {
            "selected_chats": list(cfg.chats.selected_chats),
            "luba_chat": cfg.chats.luba_chat,
        },
        "bot": {
            "admin_ids": list(cfg.bot.admin_ids or []),
            "prompt_target_channel": cfg.bot.prompt_target_channel,
        },
        "schedule": {
            "quiet_hours_start": getattr(sched, "quiet_hours_start", 22),
            "quiet_hours_end": getattr(sched, "quiet_hours_end", 10),
            "interval_minutes": int(getattr(sched, "interval_minutes", 60) or 60),
            "jitter_minutes": int(getattr(sched, "jitter_minutes", 0) or 0),
            "low_queue_threshold": int(getattr(sched, "low_queue_threshold", 3) or 0),
            "low_queue_alert_enabled": bool(
                getattr(sched, "low_queue_alert_enabled", True)
            ),
        },
        "filter": {
            "enabled": bool(getattr(filt, "enabled", False)),
            "stop_words": list(getattr(filt, "stop_words", []) or []),
            "stop_regex": str(getattr(filt, "stop_regex", "") or ""),
            "skip_links": bool(getattr(filt, "skip_links", False)),
            "skip_buttons": bool(getattr(filt, "skip_buttons", False)),
            "skip_erid": bool(getattr(filt, "skip_erid", True)),
        },
        "deduplication": {
            "enabled": bool(getattr(dedup, "enabled", True)),
            "hamming_threshold": int(getattr(dedup, "hamming_threshold", 5) or 0),
        },
        "backlog": {
            "auto_trash_days": int(getattr(backlog, "auto_trash_days", 0) or 0),
        },
        "analytics": {
            "enabled": cfg.analytics.enabled,
            "refresh_interval_minutes": cfg.analytics.refresh_interval_minutes,
        },
        "trash": {
            "retention_hours": cfg.trash.retention_hours,
        },
        "rate_limit": {
            "rate": cfg.rate_limit.rate,
            "capacity": cfg.rate_limit.capacity,
        },
        "branding": {
            "attribution": cfg.branding.attribution,
            "suggestion_caption": cfg.branding.suggestion_caption,
        },
        "ocr": {
            "enabled": cfg.ocr.enabled,
            "languages": cfg.ocr.languages,
        },
        "watermark_image": {
            "path": cfg.watermark_image.path,
            "size_ratio": cfg.watermark_image.size_ratio,
            "opacity": cfg.watermark_image.opacity,
        },
        "watermark_video": {
            "path": cfg.watermark_video.path,
            "min_size_percent": cfg.watermark_video.min_size_percent,
            "max_size_percent": cfg.watermark_video.max_size_percent,
            "min_speed": cfg.watermark_video.min_speed,
            "max_speed": cfg.watermark_video.max_speed,
        },
        "i18n": {
            "default": cfg.i18n.default,
        },
        "timezone": cfg.timezone,
    }


def _build_config_settings_payload(
    cfg: Config,
    *,
    updated_sections: list[str] | None = None,
) -> dict[str, object]:
    writable, writable_error = is_config_writable()
    payload: dict[str, object] = {
        "config_path": get_config_path(),
        "writable": writable,
        "writable_error": writable_error,
        "env_overrides": get_env_overridden_fields(),
        "config": _serialize_editable_config(cfg),
    }
    if updated_sections is not None:
        payload["status"] = "ok"
        payload["updated_sections"] = updated_sections
    return payload


def _format_bool_ini(value: bool) -> str:
    return "true" if value else "false"


def _render_pydoc_module(module: str) -> str | None:
    """Safely import an allowlisted module and render HTML documentation."""

    try:
        obj = importlib.import_module(module)
    except ImportError:
        return None
    if not inspect.ismodule(obj) or obj.__name__ != module:
        return None
    return pydoc.HTMLDoc().document(obj)


@app.get("/favicon.ico")
async def favicon() -> Response:
    """Serve the frontend favicon."""

    return _serve_frontend_asset("favicon.ico")


@app.get("/robots.txt")
async def robots() -> Response:
    """Serve the frontend robots file."""

    return _serve_frontend_asset("robots.txt")


@app.get("/placeholder.svg")
async def placeholder() -> Response:
    """Serve the frontend placeholder asset."""

    return _serve_frontend_asset("placeholder.svg")


@app.get("/manifest.webmanifest")
async def webmanifest() -> Response:
    """Serve the PWA web app manifest."""

    return _serve_frontend_asset(
        "manifest.webmanifest", media_type="application/manifest+json"
    )


@app.get("/icon.svg")
async def icon_svg() -> Response:
    """Serve the PWA vector app icon."""

    return _serve_frontend_asset("icon.svg", media_type="image/svg+xml")


@app.get("/icon-192.png")
async def icon_192() -> Response:
    """Serve the 192px PWA app icon."""

    return _serve_frontend_asset("icon-192.png", media_type="image/png")


@app.get("/icon-512.png")
async def icon_512() -> Response:
    """Serve the 512px PWA app icon."""

    return _serve_frontend_asset("icon-512.png", media_type="image/png")


@app.get("/pydoc/{module:path}", response_class=HTMLResponse)
async def render_pydoc(module: str = "") -> HTMLResponse:
    """Serve admin-only pydoc-generated documentation when explicitly enabled."""

    if not _is_pydoc_enabled():
        raise HTTPException(status_code=404, detail="Not found")

    cleaned = module.strip()
    if not cleaned:
        return HTMLResponse(
            content=(
                "<html><body><h1>pydoc</h1>"
                "<p>Specify an allowlisted module path in the URL.</p>"
                "</body></html>"
            )
        )

    if cleaned not in ALLOWED_PYDOC_MODULES:
        return HTMLResponse(
            content="Access to this module is restricted.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    html = await run_in_threadpool(_render_pydoc_module, cleaned)
    if html is None:
        return HTMLResponse(
            content="Access to this module is restricted.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return HTMLResponse(content=html)


# Import routers after shared helpers and `app` exist to avoid circular imports.
from telegram_auto_poster.web.routers import (  # noqa: E402
    ALL_ROUTERS as _WEB_ROUTERS,
)

for _web_router in _WEB_ROUTERS:
    app.include_router(_web_router)


@app.get("/", response_class=HTMLResponse)
async def index_view() -> HTMLResponse:
    """Serve the React dashboard shell."""

    return _render_spa_shell()


@app.get("/{full_path:path}", response_class=HTMLResponse)
async def spa_fallback(full_path: str) -> HTMLResponse:
    """Serve the React SPA for dashboard routes and client-side 404 pages."""

    normalized = full_path.strip("/")
    if not normalized:
        return _render_spa_shell()
    if normalized in SPA_RESERVED_PATHS:
        raise HTTPException(status_code=404, detail="Not found")
    if any(normalized.startswith(prefix) for prefix in SPA_RESERVED_PREFIXES):
        raise HTTPException(status_code=404, detail="Not found")
    return _render_spa_shell()
