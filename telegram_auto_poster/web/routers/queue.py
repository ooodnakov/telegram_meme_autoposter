"""Scheduled queue management, pause/resume, and reorder routes."""

from __future__ import annotations

import datetime

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

import telegram_auto_poster.web.app as web_app
from telegram_auto_poster.config import SCHEDULED_PATH
from telegram_auto_poster.utils.timezone import UTC, get_display_tz, now_utc

router = APIRouter()


@router.get("/api/queue")
async def api_queue(page: int = 1) -> JSONResponse:
    """Return paginated queue items."""

    return JSONResponse(await web_app._get_queue_payload(page=page))


@router.post("/api/queue/schedule")
async def api_queue_schedule(
    payload: web_app.QueueScheduleRequest,
) -> JSONResponse:
    """Reschedule a queued item."""

    return JSONResponse(
        await web_app._schedule_queue_item(payload.path, payload.scheduled_at)
    )


@router.post("/api/queue/unschedule")
async def api_queue_unschedule(payload: web_app.PathListRequest) -> JSONResponse:
    """Unschedule and remove one queued item."""

    all_paths = web_app._normalize_paths(payload.path, payload.paths)
    if len(all_paths) != 1:
        raise HTTPException(status_code=400, detail="Exactly one path is required")
    return JSONResponse(await web_app._unschedule_queue_item(all_paths[0]))


@router.get("/api/queue/pause")
async def api_queue_pause_status() -> JSONResponse:
    """Return the current auto-posting pause state."""

    state = await run_in_threadpool(web_app.get_schedule_pause_state)
    return JSONResponse(state)


@router.post("/api/queue/pause")
async def api_queue_pause_update(
    request: Request, payload: web_app.QueuePauseRequest
) -> JSONResponse:
    """Pause or resume scheduled auto-posting."""

    until_ts: int | None = None
    if payload.paused:
        if payload.indefinite:
            until_ts = -1
        elif payload.until_tomorrow:
            tz = get_display_tz()
            local_now = now_utc().astimezone(tz)
            target_local = local_now.replace(hour=9, minute=0, second=0, microsecond=0)
            if target_local <= local_now:
                target_local = target_local + datetime.timedelta(days=1)
            until_ts = int(target_local.astimezone(UTC).timestamp())
        elif payload.duration_hours is not None:
            until_ts = int(now_utc().timestamp() + payload.duration_hours * 3600)
        else:
            until_ts = -1

    state = await run_in_threadpool(
        web_app.set_schedule_pause,
        paused=payload.paused,
        until_ts=until_ts,
    )
    await web_app._record_event(
        "schedule_pause_update",
        origin="queue",
        request=request,
        extra=dict(state),
    )
    return JSONResponse({"status": "ok", **state})


@router.post("/api/queue/reorder")
async def api_queue_reorder(
    request: Request, payload: web_app.QueueReorderRequest
) -> JSONResponse:
    """Reorder existing scheduled queue items preserving the sorted slot multiset."""

    if not payload.paths:
        raise HTTPException(status_code=400, detail="No paths provided")

    validated_paths = [
        web_app._validate_media_path(
            item_path,
            allowed_prefixes=(f"{SCHEDULED_PATH}/",),
            detail="Invalid scheduled path",
        )
        for item_path in payload.paths
    ]
    updated = await run_in_threadpool(web_app.reorder_scheduled_posts, validated_paths)
    await web_app._record_event(
        "queue_reorder",
        origin="queue",
        request=request,
        extra={"count": len(updated), "paths": validated_paths},
    )
    return JSONResponse({"status": "ok", "count": len(updated)})
