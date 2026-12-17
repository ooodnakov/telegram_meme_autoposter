"""Media processing package for Telegram Meme Autoposter.

This module exposes helpers shared by the individual media processing
implementations.  In particular it provides a utility for uploading the
processed media to MinIO while preserving the submission metadata associated
with the original file.
"""

from __future__ import annotations

import os

from loguru import logger

from telegram_auto_poster.utils.general import MinioError
from telegram_auto_poster.utils.storage import storage


async def upload_processed_media(
    file_path: str,
    *,
    bucket: str,
    object_name: str,
    user_metadata: dict | None = None,
    original_name: str | None = None,
    media_hash: str | None = None,
    group_id: str | None = None,
    media_label: str = "file",
) -> None:
    """Upload processed media to MinIO, keeping submission metadata.

    Args:
        file_path: Local path to the processed file.
        bucket: MinIO bucket to upload to.
        object_name: Destination object name in MinIO.
        user_metadata: Optional pre-fetched submission metadata.
        original_name: Name of the original source file (used to look up
            metadata if ``user_metadata`` is not provided).
        media_hash: Optional hash used for deduplication.
        group_id: Optional identifier for media groups/albums.
        media_label: Human readable label for logging and error messages.

    """
    meta = user_metadata
    if meta is None:
        lookup = os.path.basename(original_name or file_path)
        meta = await storage.get_submission_metadata(lookup)

    meta_dict = meta or {}
    raw_user_id = meta_dict.get("user_id")
    raw_chat_id = meta_dict.get("chat_id")
    raw_message_id = meta_dict.get("message_id")
    raw_source = meta_dict.get("source")
    raw_group_id = meta_dict.get("group_id")
    effective_group_id = (
        group_id
        if group_id is not None
        else (raw_group_id if isinstance(raw_group_id, str) else None)
    )
    uploaded = await storage.upload_file(
        file_path,
        bucket,
        object_name,
        user_id=raw_user_id if isinstance(raw_user_id, int) else None,
        chat_id=raw_chat_id if isinstance(raw_chat_id, int) else None,
        message_id=raw_message_id if isinstance(raw_message_id, int) else None,
        media_hash=media_hash,
        group_id=effective_group_id,
        source=raw_source if isinstance(raw_source, str) else None,
    )

    if not uploaded:
        raise MinioError(
            f"Failed to upload processed {media_label} to MinIO: {object_name}"
        )

    logger.debug(f"Uploaded processed {media_label} to MinIO: {bucket}/{object_name}")


__all__ = ["upload_processed_media"]
