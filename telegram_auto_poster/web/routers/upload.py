"""Manual media upload routes."""

from __future__ import annotations

import os
import tempfile
import uuid
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

import telegram_auto_poster.web.app as web_app
from telegram_auto_poster.config import BUCKET_MAIN, PHOTOS_PATH, VIDEOS_PATH
from telegram_auto_poster.media.video import video_poster_object_name

router = APIRouter()

MAX_MEDIA_UPLOAD_BYTES = 50 * 1024 * 1024
UPLOAD_CHUNK_BYTES = 1024 * 1024
ALLOWED_IMAGE_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp"})
ALLOWED_VIDEO_EXTENSIONS = frozenset({".mp4", ".mov", ".webm", ".mkv"})
CONTENT_TYPE_TO_EXT: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
    "video/x-matroska": ".mkv",
}
ALLOWED_UPLOAD_DESTINATIONS = frozenset({"posts", "batch", "schedule"})


def _resolve_upload_kind_and_ext(
    filename: str | None, content_type: str | None
) -> tuple[str, str]:
    """Validate uploaded media extension/MIME and return ``(kind, ext)``."""

    ext = Path(filename or "").suffix.lower()
    normalized_ct = (content_type or "").split(";")[0].strip().lower()

    if not ext and normalized_ct in CONTENT_TYPE_TO_EXT:
        ext = CONTENT_TYPE_TO_EXT[normalized_ct]

    if ext in ALLOWED_IMAGE_EXTENSIONS:
        kind = "image"
    elif ext in ALLOWED_VIDEO_EXTENSIONS:
        kind = "video"
    else:
        raise HTTPException(status_code=400, detail="Unsupported media format")

    if normalized_ct and normalized_ct != "application/octet-stream":
        if kind == "image" and not normalized_ct.startswith("image/"):
            raise HTTPException(
                status_code=400, detail="Content type does not match image file"
            )
        if kind == "video" and not normalized_ct.startswith("video/"):
            raise HTTPException(
                status_code=400, detail="Content type does not match video file"
            )

    return kind, ext


@router.post("/api/upload")
async def api_upload_media(
    request: Request,
    file: UploadFile = File(...),
    destination: str = Form("posts"),
    caption: str = Form(""),
    apply_watermark: bool = Form(True),
) -> JSONResponse:
    """Upload a photo or video directly from the admin dashboard."""

    if destination not in ALLOWED_UPLOAD_DESTINATIONS:
        raise HTTPException(status_code=400, detail="Invalid upload destination")

    cleaned_caption = caption.strip()
    if len(cleaned_caption) > web_app.MAX_CAPTION_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Caption exceeds maximum length of {web_app.MAX_CAPTION_LENGTH} characters"
            ),
        )

    kind, ext = _resolve_upload_kind_and_ext(file.filename, file.content_type)
    temp_input_path: str | None = None
    temp_poster_path: str | None = None
    poster_generated = False

    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp_in:
            temp_input_path = tmp_in.name
            total_bytes = 0
            while True:
                chunk = await file.read(UPLOAD_CHUNK_BYTES)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_MEDIA_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail="Uploaded file exceeds 50 MB limit",
                    )
                tmp_in.write(chunk)

        if total_bytes == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty")

        stem = f"processed_upload_{uuid.uuid4().hex[:12]}"
        hash_fn = (
            web_app.calculate_image_hash
            if kind == "image"
            else web_app.calculate_video_hash
        )
        try:
            media_hash = await run_in_threadpool(hash_fn, temp_input_path)
        except Exception:
            media_hash = None

        user_meta: dict[str, object] = {
            "source": "web_upload",
            "caption": cleaned_caption or None,
        }

        if kind == "image":
            output_ext = ".jpg" if apply_watermark else ext
            output_name = f"{stem}{output_ext}"
            final_path = f"{PHOTOS_PATH}/{output_name}"
            if apply_watermark:
                await web_app.add_watermark_to_image(
                    temp_input_path,
                    output_name,
                    user_metadata=user_meta,
                    media_hash=media_hash,
                )
            else:
                uploaded = await web_app.storage.upload_file(
                    temp_input_path,
                    BUCKET_MAIN,
                    final_path,
                    media_hash=media_hash,
                    source="web_upload",
                )
                if not uploaded:
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Failed to upload image to storage",
                    )
        else:
            output_ext = ".mp4" if apply_watermark else ext
            output_name = f"{stem}{output_ext}"
            final_path = f"{VIDEOS_PATH}/{output_name}"
            if apply_watermark:
                await web_app.add_watermark_to_video(
                    temp_input_path,
                    output_name,
                    user_metadata=user_meta,
                    media_hash=media_hash,
                )
            else:
                uploaded = await web_app.storage.upload_file(
                    temp_input_path,
                    BUCKET_MAIN,
                    final_path,
                    media_hash=media_hash,
                    source="web_upload",
                )
                if not uploaded:
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Failed to upload video to storage",
                    )

            with tempfile.NamedTemporaryFile(
                delete=False, suffix=".webp"
            ) as tmp_poster:
                temp_poster_path = tmp_poster.name
            generated = await web_app.generate_video_poster(
                temp_input_path, temp_poster_path
            )
            if generated:
                poster_key = video_poster_object_name(final_path)
                poster_generated = bool(
                    await web_app.storage.upload_file(
                        generated, BUCKET_MAIN, poster_key
                    )
                )

        media_type = "photo" if kind == "image" else "video"
        await web_app.storage.store_submission_metadata(
            final_path,
            media_type=media_type,
            media_hash=media_hash,
            caption=cleaned_caption or None,
            source="web_upload",
        )

        result_path = final_path
        if destination == "batch":
            result_path = await web_app._ok_post(final_path)
            if (
                kind == "video"
                and poster_generated
                and temp_poster_path
                and os.path.exists(temp_poster_path)
            ):
                await web_app.storage.upload_file(
                    temp_poster_path,
                    BUCKET_MAIN,
                    video_poster_object_name(result_path),
                )
        elif destination == "schedule":
            result_path = await web_app._schedule_post(final_path)

        meta = await web_app.storage.get_submission_metadata(result_path)
        await web_app._record_event(
            "media_upload",
            origin=destination,
            request=request,
            items=[(result_path, meta)],
            extra={
                "destination": destination,
                "kind": kind,
                "apply_watermark": apply_watermark,
            },
        )
        return JSONResponse(
            {
                "status": "ok",
                "path": result_path,
                "kind": kind,
                "destination": destination,
            }
        )
    finally:
        await file.close()
        web_app.cleanup_temp_file(temp_input_path)
        web_app.cleanup_temp_file(temp_poster_path)
        await web_app._invalidate_posts_summary_cache()
