"""Settings routes for channels, runtime config, and watermark assets."""

from __future__ import annotations

import mimetypes
import re
from io import BytesIO
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image, UnidentifiedImageError
from pydantic import ValidationError

import telegram_auto_poster.web.app as web_app
from telegram_auto_poster.config import ConfigWriteError

router = APIRouter()

MAX_WATERMARK_UPLOAD_BYTES = 5 * 1024 * 1024
ALLOWED_WATERMARK_EXTENSIONS = frozenset({".png", ".webp", ".jpg", ".jpeg"})


def _validate_and_save_watermark_png(data: bytes, destination: Path) -> None:
    """Verify image integrity via Pillow and save as PNG to ``destination``."""

    with Image.open(BytesIO(data)) as img:
        img.verify()
    with Image.open(BytesIO(data)) as img:
        rgba = img.convert("RGBA")
        try:
            destination.parent.mkdir(parents=True, exist_ok=True)
            rgba.save(destination, format="PNG")
        finally:
            rgba.close()


def _resolve_watermark_asset_path(raw_path: str) -> Path | None:
    """Resolve a configured watermark path on disk if it exists."""

    if not raw_path:
        return None
    candidate = Path(raw_path).expanduser()
    if candidate.is_file():
        return candidate
    if not candidate.is_absolute():
        repo_candidate = web_app.REPO_ROOT / candidate
        if repo_candidate.is_file():
            return repo_candidate
    return None


@router.get("/api/settings/channels")
async def api_settings_channels() -> JSONResponse:
    """Return the monitored source channels from ``config.ini``."""

    changed, cfg = await run_in_threadpool(web_app.reload_config_if_changed)
    if changed:
        web_app._sync_web_globals_from_config(cfg)
    writable, writable_error = web_app.is_config_writable()
    return JSONResponse(
        {
            "selected_chats": list(cfg.chats.selected_chats),
            "config_path": web_app.get_config_path(),
            "writable": writable,
            "writable_error": writable_error,
        }
    )


@router.post("/api/settings/channels")
async def api_settings_channels_update(
    request: Request, payload: web_app.ChannelSettingsRequest
) -> JSONResponse:
    """Persist the monitored source channel list directly to ``config.ini``."""

    normalized = web_app._normalize_string_tokens(payload.selected_chats)
    try:
        updated_cfg = await run_in_threadpool(
            web_app.update_config_ini,
            {"Chats": {"selected_chats": ", ".join(normalized)}},
        )
    except ConfigWriteError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except (ValidationError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    web_app._sync_web_globals_from_config(updated_cfg)
    selected_chats = list(updated_cfg.chats.selected_chats)
    writable, writable_error = web_app.is_config_writable()

    await web_app._record_event(
        "settings_update_channels",
        origin="settings",
        request=request,
        extra={"selected_chats": selected_chats},
    )
    return JSONResponse(
        {
            "status": "ok",
            "selected_chats": selected_chats,
            "config_path": web_app.get_config_path(),
            "writable": writable,
            "writable_error": writable_error,
        }
    )


@router.get("/api/settings/config")
async def api_settings_config() -> JSONResponse:
    """Return editable operational settings from ``config.ini`` without secrets."""

    changed, cfg = await run_in_threadpool(web_app.reload_config_if_changed)
    if changed:
        web_app._sync_web_globals_from_config(cfg)
    return JSONResponse(web_app._build_config_settings_payload(cfg))


@router.patch("/api/settings/config")
async def api_settings_config_update(
    request: Request, payload: web_app.ConfigSettingsUpdateRequest
) -> JSONResponse:
    """Validate and persist editable settings into ``config.ini`` and live runtime."""

    ini_updates: dict[str, dict[str, str]] = {}
    audit_fields: list[str] = []

    def _set(section: str, key: str, value: str, *, audit_key: str) -> None:
        ini_updates.setdefault(section, {})[key] = value
        audit_fields.append(audit_key)

    if payload.telegram is not None:
        if payload.telegram.target_channels is not None:
            channels = web_app._normalize_string_tokens(
                payload.telegram.target_channels
            )
            if not channels:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="At least one target channel is required",
                )
            _set(
                "Telegram",
                "target_channels",
                ", ".join(channels),
                audit_key="telegram.target_channels",
            )

    if payload.chats is not None:
        if payload.chats.selected_chats is not None:
            selected_chats = web_app._normalize_string_tokens(
                payload.chats.selected_chats
            )
            _set(
                "Chats",
                "selected_chats",
                ", ".join(selected_chats),
                audit_key="chats.selected_chats",
            )
        if payload.chats.luba_chat is not None:
            luba = payload.chats.luba_chat.strip()
            if not luba:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="luba_chat cannot be empty",
                )
            _set("Chats", "luba_chat", luba, audit_key="chats.luba_chat")

    if payload.bot is not None:
        if payload.bot.admin_ids is not None:
            deduped_admins: list[int] = []
            seen_admins: set[int] = set()
            for uid in payload.bot.admin_ids:
                if uid <= 0:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail="Admin IDs must be positive integers",
                    )
                if uid not in seen_admins:
                    seen_admins.add(uid)
                    deduped_admins.append(uid)
            if not deduped_admins:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="At least one admin ID is required",
                )
            current_uid = request.session.get("user_id")
            if isinstance(current_uid, int) and current_uid not in seen_admins:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Cannot remove your own admin ID from admin_ids",
                )
            _set(
                "Bot",
                "admin_ids",
                ", ".join(str(uid) for uid in deduped_admins),
                audit_key="bot.admin_ids",
            )
        if payload.bot.prompt_target_channel is not None:
            _set(
                "Bot",
                "prompt_target_channel",
                web_app._format_bool_ini(payload.bot.prompt_target_channel),
                audit_key="bot.prompt_target_channel",
            )

    if payload.schedule is not None:
        if payload.schedule.quiet_hours_start is not None:
            _set(
                "Schedule",
                "quiet_hours_start",
                str(payload.schedule.quiet_hours_start),
                audit_key="schedule.quiet_hours_start",
            )
        if payload.schedule.quiet_hours_end is not None:
            _set(
                "Schedule",
                "quiet_hours_end",
                str(payload.schedule.quiet_hours_end),
                audit_key="schedule.quiet_hours_end",
            )
        if payload.schedule.interval_minutes is not None:
            _set(
                "Schedule",
                "interval_minutes",
                str(payload.schedule.interval_minutes),
                audit_key="schedule.interval_minutes",
            )
        if payload.schedule.jitter_minutes is not None:
            _set(
                "Schedule",
                "jitter_minutes",
                str(payload.schedule.jitter_minutes),
                audit_key="schedule.jitter_minutes",
            )
        if payload.schedule.low_queue_threshold is not None:
            _set(
                "Schedule",
                "low_queue_threshold",
                str(payload.schedule.low_queue_threshold),
                audit_key="schedule.low_queue_threshold",
            )
        if payload.schedule.low_queue_alert_enabled is not None:
            _set(
                "Schedule",
                "low_queue_alert_enabled",
                web_app._format_bool_ini(payload.schedule.low_queue_alert_enabled),
                audit_key="schedule.low_queue_alert_enabled",
            )

    if payload.filter is not None:
        if payload.filter.enabled is not None:
            _set(
                "Filter",
                "enabled",
                web_app._format_bool_ini(payload.filter.enabled),
                audit_key="filter.enabled",
            )
        if payload.filter.stop_words is not None:
            words = web_app._normalize_string_tokens(payload.filter.stop_words)
            _set(
                "Filter",
                "stop_words",
                ", ".join(words),
                audit_key="filter.stop_words",
            )
        if payload.filter.stop_regex is not None:
            regex_pattern = payload.filter.stop_regex.strip()
            if regex_pattern:
                try:
                    re.compile(regex_pattern)
                except re.error as exc:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=f"Invalid filter.stop_regex: {exc}",
                    ) from exc
            _set(
                "Filter",
                "stop_regex",
                regex_pattern,
                audit_key="filter.stop_regex",
            )
        if payload.filter.skip_links is not None:
            _set(
                "Filter",
                "skip_links",
                web_app._format_bool_ini(payload.filter.skip_links),
                audit_key="filter.skip_links",
            )
        if payload.filter.skip_buttons is not None:
            _set(
                "Filter",
                "skip_buttons",
                web_app._format_bool_ini(payload.filter.skip_buttons),
                audit_key="filter.skip_buttons",
            )
        if payload.filter.skip_erid is not None:
            _set(
                "Filter",
                "skip_erid",
                web_app._format_bool_ini(payload.filter.skip_erid),
                audit_key="filter.skip_erid",
            )

    if payload.deduplication is not None:
        if payload.deduplication.enabled is not None:
            _set(
                "Deduplication",
                "enabled",
                web_app._format_bool_ini(payload.deduplication.enabled),
                audit_key="deduplication.enabled",
            )
        if payload.deduplication.hamming_threshold is not None:
            _set(
                "Deduplication",
                "hamming_threshold",
                str(payload.deduplication.hamming_threshold),
                audit_key="deduplication.hamming_threshold",
            )

    if payload.backlog is not None and payload.backlog.auto_trash_days is not None:
        _set(
            "Backlog",
            "auto_trash_days",
            str(payload.backlog.auto_trash_days),
            audit_key="backlog.auto_trash_days",
        )

    if payload.analytics is not None:
        if payload.analytics.enabled is not None:
            _set(
                "Analytics",
                "enabled",
                web_app._format_bool_ini(payload.analytics.enabled),
                audit_key="analytics.enabled",
            )
        if payload.analytics.refresh_interval_minutes is not None:
            _set(
                "Analytics",
                "refresh_interval_minutes",
                str(payload.analytics.refresh_interval_minutes),
                audit_key="analytics.refresh_interval_minutes",
            )

    if payload.trash is not None and payload.trash.retention_hours is not None:
        _set(
            "Trash",
            "retention_hours",
            str(payload.trash.retention_hours),
            audit_key="trash.retention_hours",
        )

    if payload.rate_limit is not None:
        if payload.rate_limit.rate is not None:
            _set(
                "RateLimit",
                "rate",
                f"{payload.rate_limit.rate:g}",
                audit_key="rate_limit.rate",
            )
        if payload.rate_limit.capacity is not None:
            _set(
                "RateLimit",
                "capacity",
                str(payload.rate_limit.capacity),
                audit_key="rate_limit.capacity",
            )

    if payload.branding is not None:
        if payload.branding.attribution is not None:
            _set(
                "Branding",
                "attribution",
                payload.branding.attribution.strip(),
                audit_key="branding.attribution",
            )
        if payload.branding.suggestion_caption is not None:
            _set(
                "Branding",
                "suggestion_caption",
                payload.branding.suggestion_caption.strip(),
                audit_key="branding.suggestion_caption",
            )

    if payload.ocr is not None:
        if payload.ocr.enabled is not None:
            _set(
                "OCR",
                "enabled",
                web_app._format_bool_ini(payload.ocr.enabled),
                audit_key="ocr.enabled",
            )
        if payload.ocr.languages is not None:
            langs = payload.ocr.languages.strip()
            if not langs:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="ocr.languages cannot be empty",
                )
            _set("OCR", "languages", langs, audit_key="ocr.languages")

    if payload.watermark_image is not None:
        if payload.watermark_image.path is not None:
            wm_path = payload.watermark_image.path.strip()
            if not wm_path:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="watermark_image.path cannot be empty",
                )
            _set(
                "WatermarkImage",
                "path",
                wm_path,
                audit_key="watermark_image.path",
            )
        if payload.watermark_image.size_ratio is not None:
            _set(
                "WatermarkImage",
                "size_ratio",
                f"{payload.watermark_image.size_ratio:g}",
                audit_key="watermark_image.size_ratio",
            )
        if payload.watermark_image.opacity is not None:
            _set(
                "WatermarkImage",
                "opacity",
                str(payload.watermark_image.opacity),
                audit_key="watermark_image.opacity",
            )

    if payload.watermark_video is not None:
        if payload.watermark_video.path is not None:
            wm_video_path = payload.watermark_video.path.strip()
            if not wm_video_path:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="watermark_video.path cannot be empty",
                )
            _set(
                "WatermarkVideo",
                "path",
                wm_video_path,
                audit_key="watermark_video.path",
            )
        if payload.watermark_video.min_size_percent is not None:
            _set(
                "WatermarkVideo",
                "min_size_percent",
                str(payload.watermark_video.min_size_percent),
                audit_key="watermark_video.min_size_percent",
            )
        if payload.watermark_video.max_size_percent is not None:
            _set(
                "WatermarkVideo",
                "max_size_percent",
                str(payload.watermark_video.max_size_percent),
                audit_key="watermark_video.max_size_percent",
            )
        if payload.watermark_video.min_speed is not None:
            _set(
                "WatermarkVideo",
                "min_speed",
                str(payload.watermark_video.min_speed),
                audit_key="watermark_video.min_speed",
            )
        if payload.watermark_video.max_speed is not None:
            _set(
                "WatermarkVideo",
                "max_speed",
                str(payload.watermark_video.max_speed),
                audit_key="watermark_video.max_speed",
            )

    if payload.i18n is not None and payload.i18n.default is not None:
        default_lang = payload.i18n.default.strip().lower()
        if default_lang not in web_app.LANGUAGES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Unsupported default language: {default_lang}",
            )
        _set("I18n", "default", default_lang, audit_key="i18n.default")

    if not ini_updates:
        cfg = await run_in_threadpool(web_app.get_config)
        return JSONResponse(
            web_app._build_config_settings_payload(cfg, updated_sections=[])
        )

    try:
        updated_cfg = await run_in_threadpool(web_app.update_config_ini, ini_updates)
    except ConfigWriteError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except (ValidationError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    web_app._sync_web_globals_from_config(updated_cfg)

    updated_sections = sorted(ini_updates.keys())
    await web_app._record_event(
        "settings_update_config",
        origin="settings",
        request=request,
        extra={
            "sections": updated_sections,
            "fields": sorted(set(audit_fields)),
        },
    )
    return JSONResponse(
        web_app._build_config_settings_payload(
            updated_cfg,
            updated_sections=updated_sections,
        )
    )


@router.get("/api/settings/watermark/asset")
async def api_settings_watermark_asset(kind: str = "image") -> FileResponse:
    """Serve the configured image or video watermark asset for live preview."""

    if kind not in {"image", "video"}:
        raise HTTPException(status_code=400, detail="Invalid watermark kind")

    changed, cfg = await run_in_threadpool(web_app.reload_config_if_changed)
    if changed:
        web_app._sync_web_globals_from_config(cfg)

    raw_path = cfg.watermark_image.path if kind == "image" else cfg.watermark_video.path
    resolved = _resolve_watermark_asset_path(raw_path)
    if resolved is None:
        raise HTTPException(status_code=404, detail="Watermark asset not found")

    media_type, _ = mimetypes.guess_type(str(resolved))
    return FileResponse(
        resolved,
        media_type=media_type or "image/png",
        headers={"Cache-Control": "no-cache"},
    )


@router.post("/api/settings/watermark")
async def api_settings_watermark_upload(
    request: Request,
    file: UploadFile = File(...),
    target: str = Form("both"),
) -> JSONResponse:
    """Upload a PNG/WebP/JPG watermark image and update ``config.ini``."""

    if target not in {"image", "video", "both"}:
        raise HTTPException(status_code=400, detail="Invalid watermark target")

    try:
        filename = file.filename or ""
        ext = Path(filename).suffix.lower()
        content_type = (file.content_type or "").lower()
        if ext and ext not in ALLOWED_WATERMARK_EXTENSIONS:
            raise HTTPException(status_code=400, detail="Unsupported image format")
        if content_type and content_type != "application/octet-stream":
            if not content_type.startswith("image/"):
                raise HTTPException(status_code=400, detail="Unsupported image type")

        chunks: list[bytes] = []
        total_size = 0
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            total_size += len(chunk)
            if total_size > MAX_WATERMARK_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail="Watermark exceeds 5 MB limit",
                )
            chunks.append(chunk)

        if total_size == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty")

        raw_bytes = b"".join(chunks)
        dest_path = web_app.WATERMARKS_DIR / f"wm_{target}.png"
        try:
            await run_in_threadpool(
                _validate_and_save_watermark_png, raw_bytes, dest_path
            )
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise HTTPException(
                status_code=400, detail="Invalid watermark image"
            ) from exc

        saved_path = dest_path.as_posix()
        ini_updates: dict[str, dict[str, str]] = {}
        if target in {"image", "both"}:
            ini_updates.setdefault("WatermarkImage", {})["path"] = saved_path
        if target in {"video", "both"}:
            ini_updates.setdefault("WatermarkVideo", {})["path"] = saved_path

        try:
            updated_cfg = await run_in_threadpool(
                web_app.update_config_ini, ini_updates
            )
        except ConfigWriteError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
            ) from exc
        except (ValidationError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc

        web_app._sync_web_globals_from_config(updated_cfg)
        await web_app._record_event(
            "settings_upload_watermark",
            origin="settings",
            request=request,
            extra={"path": saved_path, "target": target},
        )
        return JSONResponse({"status": "ok", "path": saved_path, "target": target})
    finally:
        await file.close()
