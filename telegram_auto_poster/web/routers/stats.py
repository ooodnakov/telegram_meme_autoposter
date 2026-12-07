"""Dashboard, statistics, leaderboard, and Telegram analytics history routes."""

from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse

import telegram_auto_poster.web.app as web_app
from telegram_auto_poster.utils.timezone import now_utc

router = APIRouter()


@router.get("/api/dashboard")
async def api_dashboard() -> JSONResponse:
    """Return dashboard counts and recent events."""

    return JSONResponse(await web_app._get_dashboard_payload())


@router.get("/api/stats")
async def api_stats() -> JSONResponse:
    """Return analytics and runtime statistics."""

    return JSONResponse(await web_app._get_stats_payload())


@router.post("/api/stats/reset")
async def api_stats_reset(
    request: Request, _payload: web_app.ResetRequest | None = None
) -> JSONResponse:
    """Reset daily statistics."""

    return JSONResponse(await web_app._reset_stats_data(request))


@router.get("/api/leaderboard")
async def api_leaderboard() -> JSONResponse:
    """Return submission leaderboards."""

    return JSONResponse(await web_app.stats.get_leaderboard())


@router.post("/api/leaderboard/reset")
async def api_leaderboard_reset(
    request: Request, _payload: web_app.ResetRequest | None = None
) -> JSONResponse:
    """Reset leaderboard metrics."""

    return JSONResponse(await web_app._reset_leaderboard_data(request))


@router.get("/api/stats/telegram/history")
async def api_telegram_analytics_history(
    page: int = 1, per_page: int = 100
) -> JSONResponse:
    """Return a paginated history of automatically collected Telegram stats."""

    page = max(page, 1)
    per_page = min(max(per_page, 1), 500)
    count, items = await asyncio.gather(
        web_app.get_channel_analytics_history_count(),
        web_app.get_channel_analytics_history(
            offset=(page - 1) * per_page, limit=per_page
        ),
    )
    return JSONResponse(
        {
            "items": items,
            "page": page,
            "per_page": per_page,
            "total_items": count,
            "total_pages": max(1, (count + per_page - 1) // per_page),
        }
    )


@router.get("/api/stats/telegram/history/export")
async def api_export_telegram_analytics_history() -> Response:
    """Download the complete Telegram analytics history as a JSON document."""

    exported_at = now_utc()
    total = await web_app.get_channel_analytics_history_count()

    async def stream_export():
        yield '{"exported_at":'
        yield json.dumps(exported_at.isoformat())
        yield ',"snapshots":['
        first = True
        page_size = 100
        for offset in range(0, total, page_size):
            items = await web_app.get_channel_analytics_history(
                offset=offset, limit=min(page_size, total - offset)
            )
            for item in items:
                if not first:
                    yield ","
                yield json.dumps(item, ensure_ascii=False, separators=(",", ":"))
                first = False
        yield "]}"

    filename = f"telegram-analytics-{exported_at:%Y%m%dT%H%M%SZ}.json"
    return StreamingResponse(
        stream_export(),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
