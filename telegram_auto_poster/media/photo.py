"""Image processing helpers for watermarking and uploading photos."""

import asyncio
import os
import tempfile
import threading
from functools import lru_cache
from pathlib import Path
from random import randint

import piexif
from loguru import logger
from PIL import Image, ImageOps

from telegram_auto_poster.config import BUCKET_MAIN, CONFIG, PHOTOS_PATH
from telegram_auto_poster.media import upload_processed_media

_OVERLAY_CACHE_LOCK = threading.RLock()


@lru_cache(maxsize=8)
def _load_overlay_rgba(
    path_str: str,
    mtime_ns: int,
    file_size: int,
) -> Image.Image:
    """Decode and cache a watermark image in RGBA mode keyed by path and file stat."""
    del mtime_ns, file_size  # Part of the cache key for invalidation on file change.
    with Image.open(path_str) as raw_overlay:
        rgba = raw_overlay.convert("RGBA")
        rgba.load()
        return rgba


@lru_cache(maxsize=32)
def _get_prepared_overlay(
    path_str: str,
    mtime_ns: int,
    file_size: int,
    new_w: int,
    new_h: int,
    opacity: int,
) -> Image.Image:
    """Return a cached resized and opacity-scaled RGBA watermark image."""
    base_overlay = _load_overlay_rgba(path_str, mtime_ns, file_size)
    resized = base_overlay.resize((new_w, new_h), Image.Resampling.LANCZOS)
    try:
        r_band, g_band, b_band, alpha_band = resized.split()
        scale = opacity / 255.0
        lut = [int(round(p * scale)) for p in range(256)]
        scaled_alpha = alpha_band.point(lut)
        blended = Image.merge("RGBA", (r_band, g_band, b_band, scaled_alpha))
        blended.load()
        return blended
    finally:
        resized.close()


def clear_watermark_cache() -> None:
    """Clear cached decoded and prepared watermark overlay images."""
    with _OVERLAY_CACHE_LOCK:
        _get_prepared_overlay.cache_clear()
        _load_overlay_rgba.cache_clear()


def _get_overlay_copy(
    overlay_source: Path,
    base_width: int,
    base_height: int,
    size_ratio: float,
    opacity: int,
) -> Image.Image:
    """Fetch a thread-safe copy of the sized, opacity-scaled watermark overlay."""
    path_str = str(overlay_source)
    stat_result = overlay_source.stat()
    mtime_ns = stat_result.st_mtime_ns
    file_size = stat_result.st_size

    with _OVERLAY_CACHE_LOCK:
        base_overlay = _load_overlay_rgba(path_str, mtime_ns, file_size)
        orig_w, orig_h = base_overlay.size
        target_side = max(1, int(min(base_width, base_height) * size_ratio))
        if orig_w >= orig_h and orig_w > 0:
            new_w = target_side
            new_h = max(1, int(round(target_side * orig_h / orig_w)))
        elif orig_h > 0:
            new_h = target_side
            new_w = max(1, int(round(target_side * orig_w / orig_h)))
        else:
            new_w = target_side
            new_h = target_side

        new_w = min(new_w, base_width)
        new_h = min(new_h, base_height)

        prepared = _get_prepared_overlay(
            path_str,
            mtime_ns,
            file_size,
            new_w,
            new_h,
            opacity,
        )
        return prepared.copy()


def _apply_watermark_sync(
    input_path: str,
    output_path: str,
    overlay_source: Path,
    size_ratio: float,
    opacity: int,
    attribution: str | None,
) -> None:
    """Apply watermark and EXIF metadata synchronously on a worker thread."""
    with Image.open(input_path) as raw_base:
        transposed = ImageOps.exif_transpose(raw_base) or raw_base
        base = transposed.convert("RGB")
        if transposed is not raw_base:
            transposed.close()

    try:
        blended_overlay = _get_overlay_copy(
            overlay_source,
            base.width,
            base.height,
            size_ratio,
            opacity,
        )
        try:
            max_x = max(0, base.width - blended_overlay.width)
            max_y = max(0, base.height - blended_overlay.height)
            position = (randint(0, max_x), randint(0, max_y))
            base.paste(blended_overlay, position, blended_overlay)
        finally:
            blended_overlay.close()

        exif_dict: dict[str, dict[int, bytes]] = {"0th": {}}
        if attribution:
            encoded_attribution = attribution.encode("utf-8")
            exif_dict["0th"][piexif.ImageIFD.Artist] = encoded_attribution
            exif_dict["0th"][piexif.ImageIFD.ImageDescription] = encoded_attribution
            exif_dict["0th"][piexif.ImageIFD.Copyright] = encoded_attribution

        exif_bytes = piexif.dump(exif_dict)
        base.save(output_path, format="JPEG", exif=exif_bytes)
    finally:
        base.close()


async def add_watermark_to_image(
    input_path: str,
    output_filename: str,
    user_metadata: dict | None = None,
    media_hash: str | None = None,
    group_id: str | None = None,
    *,
    keep_output: bool = False,
) -> str | None:
    """Add a semi-transparent watermark to an image and upload it.

    Args:
        input_path: Path to the local file.
        output_filename: Name for the output file in MinIO.
        user_metadata: Optional submission metadata to attach to the upload.
        media_hash: Optional hash used for deduplication.
        group_id: Optional album identifier for media groups.
        keep_output: When ``True``, retain and return the local processed file
            path so callers can send it directly without re-downloading from
            MinIO. The caller becomes responsible for deleting the file.

    Returns:
        Local path to the processed image when ``keep_output`` is ``True``,
        otherwise ``None``.

    """
    temp_output = None
    should_cleanup = True

    try:
        temp_output = tempfile.NamedTemporaryFile(delete=False, suffix=".jpg")
        temp_output.close()
        output_path = temp_output.name

        image_cfg = CONFIG.watermark_image
        overlay_source = Path(image_cfg.path).expanduser()
        attribution = CONFIG.branding.attribution

        await asyncio.to_thread(
            _apply_watermark_sync,
            input_path,
            output_path,
            overlay_source,
            image_cfg.size_ratio,
            image_cfg.opacity,
            attribution,
        )

        output_object = os.path.basename(output_filename)
        await upload_processed_media(
            output_path,
            bucket=BUCKET_MAIN,
            object_name=f"{PHOTOS_PATH}/{output_object}",
            user_metadata=user_metadata,
            original_name=input_path,
            media_hash=media_hash,
            group_id=group_id,
            media_label="image",
        )

        logger.info(
            f"Processed image and saved to MinIO: {BUCKET_MAIN}/{PHOTOS_PATH}/{output_object}"
        )
        if keep_output:
            should_cleanup = False
            return output_path
        return None

    finally:
        if should_cleanup and temp_output and os.path.exists(temp_output.name):
            os.unlink(temp_output.name)
