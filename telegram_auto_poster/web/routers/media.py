"""Media listing, moderation actions, batch, trash, stale purge, and media serving routes."""

from __future__ import annotations

import asyncio
import datetime
import mimetypes

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

import telegram_auto_poster.web.app as web_app
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    TRASH_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.media.video import POSTERS_PATH
from telegram_auto_poster.utils.timezone import now_utc

router = APIRouter()

_MEDIA_CONTENT_TYPES: dict[str, str] = {
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
}

_SERVABLE_MEDIA_PREFIXES = (
    f"{PHOTOS_PATH}/",
    f"{VIDEOS_PATH}/",
    f"{SCHEDULED_PATH}/",
    f"{TRASH_PATH}/",
    f"{POSTERS_PATH}/",
)


def _guess_media_content_type(path: str) -> str:
    lowered = path.lower()
    for ext, content_type in _MEDIA_CONTENT_TYPES.items():
        if lowered.endswith(ext):
            return content_type
    guessed, _ = mimetypes.guess_type(path)
    return guessed or "application/octet-stream"


@router.get("/api/suggestions")
async def api_suggestions(page: int = 1, sort: str = "newest") -> JSONResponse:
    """Return paginated suggestions awaiting review."""

    sanitized_sort = web_app._sanitize_posts_sort(sort)
    suggestions = await web_app._collect_post_summary_groups(True)
    sorted_suggestions = web_app._sort_posts_groups(suggestions, sanitized_sort)
    count = len(sorted_suggestions)
    page, total_pages, offset = web_app._paginate(count, page, web_app.ITEMS_PER_PAGE)
    items = await web_app._hydrate_post_groups(
        sorted_suggestions[offset : offset + web_app.ITEMS_PER_PAGE]
    )
    return JSONResponse(
        {
            "items": items,
            "page": page,
            "per_page": web_app.ITEMS_PER_PAGE,
            "total_pages": total_pages,
            "total_items": count,
            "sort": sanitized_sort,
        }
    )


@router.get("/api/posts")
async def api_posts(
    page: int = 1,
    q: str = "",
    kind: str = "all",
    layout: str = "all",
    source: str = "all",
    sort: str = "newest",
    age: str = "all",
) -> JSONResponse:
    """Return paginated processed posts awaiting publication."""

    sanitized_kind = web_app._sanitize_posts_kind(kind)
    sanitized_layout = web_app._sanitize_posts_layout(layout)
    normalized_source = web_app._normalize_posts_source(source)
    sanitized_sort = web_app._sanitize_posts_sort(sort)
    sanitized_age = web_app._sanitize_posts_age(age)
    normalized_query = q.strip()

    posts = await web_app._collect_post_summary_groups(False)
    sources = sorted(
        {
            source_name
            for post in posts
            for source_name in [post.get("source")]
            if isinstance(source_name, str) and source_name
        }
    )
    filtered_posts = web_app._sort_posts_groups(
        web_app._filter_posts_groups(
            posts,
            query=normalized_query,
            kind=sanitized_kind,
            layout=sanitized_layout,
            source=normalized_source,
            age=sanitized_age,
        ),
        sanitized_sort,
    )
    count = len(filtered_posts)
    page, total_pages, offset = web_app._paginate(count, page, web_app.ITEMS_PER_PAGE)
    items = await web_app._hydrate_post_groups(
        filtered_posts[offset : offset + web_app.ITEMS_PER_PAGE]
    )
    return JSONResponse(
        {
            "items": items,
            "page": page,
            "per_page": web_app.ITEMS_PER_PAGE,
            "total_pages": total_pages,
            "total_items": count,
            "filters": {
                "q": normalized_query,
                "kind": sanitized_kind,
                "layout": sanitized_layout,
                "source": normalized_source or "all",
                "sort": sanitized_sort,
                "age": sanitized_age,
                "sources": sources,
            },
        }
    )


@router.post("/api/posts/purge-stale")
async def api_posts_purge_stale(
    request: Request, payload: web_app.PurgeStaleRequest
) -> JSONResponse:
    """Move pending photos and videos older than ``older_than_days`` to trash."""

    photos, videos = await asyncio.gather(
        web_app.storage.list_files(BUCKET_MAIN, prefix=f"{PHOTOS_PATH}/"),
        web_app.storage.list_files(BUCKET_MAIN, prefix=f"{VIDEOS_PATH}/"),
    )
    pending_paths = [
        path for path in (*photos, *videos) if not web_app._is_batch_item(path)
    ]
    metas = await web_app._get_metas_for_paths(pending_paths)
    cutoff = now_utc() - datetime.timedelta(days=payload.older_than_days)

    trashed_items: list[tuple[str, dict[str, object] | None]] = []
    try:
        for path, meta in metas:
            created_at = web_app._parse_utc_datetime(
                meta.get("timestamp") if meta else None
            )
            if created_at is None:
                created_at = await web_app._stat_object_last_modified(path)
            if created_at is None or created_at > cutoff:
                continue
            await web_app.move_to_trash(path)
            trashed_items.append((path, meta))
    finally:
        if trashed_items:
            await web_app._invalidate_posts_summary_cache()

    await web_app._record_event(
        "posts_purge_stale",
        origin="posts",
        request=request,
        items=trashed_items,
        extra={
            "older_than_days": payload.older_than_days,
            "trashed_count": len(trashed_items),
        },
    )
    return JSONResponse(
        {
            "status": "ok",
            "trashed_count": len(trashed_items),
            "older_than_days": payload.older_than_days,
        }
    )


@router.get("/api/batch")
async def api_batch(page: int = 1) -> JSONResponse:
    """Return paginated batch groups."""

    groups = await web_app._collect_batch_summary_groups()
    count = len(groups)
    page, total_pages, offset = web_app._paginate(count, page, web_app.ITEMS_PER_PAGE)
    items = await web_app._hydrate_post_groups(
        groups[offset : offset + web_app.ITEMS_PER_PAGE]
    )
    return JSONResponse(
        {
            "items": items,
            "page": page,
            "per_page": web_app.ITEMS_PER_PAGE,
            "total_pages": total_pages,
            "total_items": count,
        }
    )


@router.get("/api/trash")
async def api_trash(page: int = 1) -> JSONResponse:
    """Return paginated trash groups."""

    groups = await web_app._collect_trash_summary_groups(purge=True)
    count = len(groups)
    page, total_pages, offset = web_app._paginate(count, page, web_app.ITEMS_PER_PAGE)
    items = await web_app._hydrate_post_groups(
        groups[offset : offset + web_app.ITEMS_PER_PAGE]
    )
    return JSONResponse(
        {
            "items": items,
            "page": page,
            "per_page": web_app.ITEMS_PER_PAGE,
            "total_pages": total_pages,
            "total_items": count,
        }
    )


@router.post("/api/actions")
async def api_actions(request: Request, payload: web_app.ActionRequest) -> JSONResponse:
    """Execute one moderation action."""

    result = await web_app._perform_action(
        request,
        action=payload.action,
        path=payload.path,
        paths=payload.paths,
        origin=payload.origin,
    )
    return JSONResponse(result)


@router.post("/api/actions/bulk")
async def api_actions_bulk(
    request: Request, payload: web_app.BulkActionRequest
) -> JSONResponse:
    """Execute one moderation action across multiple media groups."""

    return JSONResponse(await web_app._perform_bulk_actions(request, payload))


@router.post("/api/batch/undo")
async def api_batch_undo(
    request: Request, payload: web_app.PathListRequest
) -> JSONResponse:
    """Restore batch items back to processed media."""

    return JSONResponse(
        await web_app._undo_batch_items(request, path=payload.path, paths=payload.paths)
    )


@router.post("/api/media/caption")
async def api_media_caption(
    request: Request, payload: web_app.MediaCaptionRequest
) -> JSONResponse:
    """Update media caption and submitter attribution metadata."""

    return JSONResponse(await web_app._update_media_caption(request, payload))


@router.post("/api/batch/send")
async def api_batch_send(request: Request) -> JSONResponse:
    """Send all batch items immediately."""

    return JSONResponse(await web_app._send_batch_now(request))


@router.post("/api/batch/manual-schedule")
async def api_batch_manual_schedule(
    request: Request, payload: web_app.ManualScheduleRequest
) -> JSONResponse:
    """Schedule one or more batch items manually."""

    return JSONResponse(
        await web_app._manual_schedule_batch(
            request,
            scheduled_at=payload.scheduled_at,
            path=payload.path,
            paths=payload.paths,
            origin=payload.origin,
        )
    )


@router.post("/api/batch/schedule-all")
async def api_batch_schedule_all(request: Request) -> JSONResponse:
    """Schedule all current batch items into consecutive available slots."""

    groups = await web_app._collect_batch_summary_groups()
    batch_paths = web_app._normalize_paths(
        None,
        [
            item["path"]
            for group in groups
            for group_items in [group.get("items")]
            if isinstance(group_items, list)
            for item in group_items
            if isinstance(item, dict) and isinstance(item.get("path"), str)
        ],
    )
    if not batch_paths:
        return JSONResponse({"status": "ok", "scheduled_count": 0})

    metas = await web_app._get_metas_for_paths(batch_paths)
    scheduled_posts = list(await run_in_threadpool(web_app.get_scheduled_posts))

    cfg = web_app.get_config()
    sched_cfg = getattr(cfg, "schedule", None)
    quiet_start = getattr(
        web_app,
        "QUIET_START",
        int(getattr(sched_cfg, "quiet_hours_start", 22) or 22),
    )
    quiet_end = getattr(
        web_app,
        "QUIET_END",
        int(getattr(sched_cfg, "quiet_hours_end", 10) or 10),
    )
    interval_minutes = int(getattr(sched_cfg, "interval_minutes", 60) or 60)
    jitter_minutes = int(getattr(sched_cfg, "jitter_minutes", 0) or 0)

    scheduled_items: list[tuple[str, dict[str, object] | None]] = []
    try:
        for item_path, meta in metas:
            next_slot = web_app.find_next_available_slot(
                now_utc(),
                scheduled_posts,
                quiet_start,
                quiet_end,
                interval_minutes=interval_minutes,
                jitter_minutes=jitter_minutes,
            )
            slot_ts = int(next_slot.timestamp())
            new_object_name = await web_app._schedule_post_at(item_path, slot_ts)
            scheduled_posts.append((new_object_name, slot_ts))
            scheduled_items.append((item_path, meta))
    finally:
        await web_app._invalidate_posts_summary_cache()

    await web_app._record_event(
        "batch_schedule_all",
        origin="batch",
        request=request,
        items=scheduled_items,
        extra={"scheduled_count": len(scheduled_items)},
    )
    return JSONResponse({"status": "ok", "scheduled_count": len(scheduled_items)})


@router.post("/api/trash/restore")
async def api_trash_restore(payload: web_app.PathListRequest) -> JSONResponse:
    """Restore trashed items."""

    return JSONResponse(await web_app._restore_trash_items(payload.path, payload.paths))


@router.post("/api/trash/delete")
async def api_trash_delete(payload: web_app.PathListRequest) -> JSONResponse:
    """Delete trashed items permanently."""

    return JSONResponse(await web_app._delete_trash_items(payload.path, payload.paths))


@router.get("/media/{path:path}")
async def serve_media_object(path: str) -> Response:
    """Serve stored media and video poster objects safely through the web app."""

    validated_path = web_app._validate_media_path(
        path,
        allowed_prefixes=_SERVABLE_MEDIA_PREFIXES,
        detail="Invalid media path",
    )
    if not await web_app.storage.file_exists(validated_path, BUCKET_MAIN):
        raise HTTPException(status_code=404, detail="Media object not found")
    data = await web_app.storage.get_object_data(validated_path, BUCKET_MAIN)
    return Response(
        content=data,
        media_type=_guess_media_content_type(validated_path),
        headers={"Cache-Control": "private, max-age=3600"},
    )
