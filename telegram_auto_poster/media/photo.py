"""Image processing helpers for watermarking and uploading photos."""

import asyncio
import os
import tempfile
from pathlib import Path
from random import randint

import piexif
from loguru import logger
from PIL import Image, ImageOps

from telegram_auto_poster.config import BUCKET_MAIN, CONFIG, PHOTOS_PATH
from telegram_auto_poster.media import upload_processed_media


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
        with Image.open(overlay_source) as raw_overlay:
            orig_w, orig_h = raw_overlay.size
            target_side = max(1, int(min(base.width, base.height) * size_ratio))
            if orig_w >= orig_h and orig_w > 0:
                new_w = target_side
                new_h = max(1, int(round(target_side * orig_h / orig_w)))
            elif orig_h > 0:
                new_h = target_side
                new_w = max(1, int(round(target_side * orig_w / orig_h)))
            else:
                new_w = target_side
                new_h = target_side

            new_w = min(new_w, base.width)
            new_h = min(new_h, base.height)

            overlay = raw_overlay.convert("RGBA").resize(
                (new_w, new_h),
                Image.Resampling.LANCZOS,
            )

        try:
            r_band, g_band, b_band, alpha_band = overlay.split()
            scale = opacity / 255.0
            scaled_alpha = alpha_band.point(lambda p: int(round(p * scale)))
            blended_overlay = Image.merge(
                "RGBA", (r_band, g_band, b_band, scaled_alpha)
            )
            try:
                max_x = max(0, base.width - blended_overlay.width)
                max_y = max(0, base.height - blended_overlay.height)
                position = (randint(0, max_x), randint(0, max_y))
                base.paste(blended_overlay, position, blended_overlay)
            finally:
                blended_overlay.close()
        finally:
            overlay.close()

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
) -> None:
    """Add a semi-transparent watermark to an image and upload it.

    Args:
        input_path: Path to the local file.
        output_filename: Name for the output file in MinIO.
        user_metadata: Optional submission metadata to attach to the upload.
        media_hash: Optional hash used for deduplication.
        group_id: Optional album identifier for media groups.

    Returns:
        None

    """
    temp_output = None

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

    finally:
        if temp_output and os.path.exists(temp_output.name):
            os.unlink(temp_output.name)
