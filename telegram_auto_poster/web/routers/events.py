"""Event history and SSE stream routes."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse

import telegram_auto_poster.web.app as web_app

router = APIRouter()


@router.get("/api/events")
async def api_events(
    page: int = 1,
    q: str | None = None,
    origin: str | None = None,
) -> JSONResponse:
    """Return paginated administrative events."""

    return JSONResponse(
        await web_app._get_events_payload(page=page, q=q, origin=origin)
    )


@router.post("/api/events/reset")
async def api_events_reset(
    request: Request, _payload: web_app.ResetRequest | None = None
) -> JSONResponse:
    """Clear event history."""

    return JSONResponse(await web_app._reset_events_history(request))


@router.get("/api/stream")
async def api_stream(request: Request, once: bool = False) -> StreamingResponse:
    """Stream live dashboard count snapshots over Server-Sent Events."""

    return StreamingResponse(
        web_app._event_stream_generator(request, once=once),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
