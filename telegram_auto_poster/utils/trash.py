"""Helpers for moving media into and out of the trash."""

from __future__ import annotations

from datetime import datetime, timedelta

from loguru import logger
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    CONFIG,
    PHOTOS_PATH,
    TRASH_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.db import (
    add_trashed_post,
    get_expired_trashed_posts,
    remove_trashed_post,
)
from telegram_auto_poster.utils.storage import storage
from telegram_auto_poster.utils.timezone import UTC, now_utc


def _detect_media_type(path: str) -> str:
    if not path or path.startswith("/") or "\\" in path:
        raise ValueError(f"Invalid media path: {path}")
    parts = path.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise ValueError(f"Invalid media path: {path}")
    if path.startswith(f"{PHOTOS_PATH}/") and len(parts) >= 2:
        return "photo"
    if path.startswith(f"{VIDEOS_PATH}/") and len(parts) >= 2:
        return "video"
    if path.startswith(f"{TRASH_PATH}/{PHOTOS_PATH}/") and len(parts) >= 3:
        return "photo"
    if path.startswith(f"{TRASH_PATH}/{VIDEOS_PATH}/") and len(parts) >= 3:
        return "video"
    raise ValueError(f"Unable to detect media type for path: {path}")


def _trash_path_for(path: str) -> str:
    if path.startswith(f"{TRASH_PATH}/"):
        return path
    return f"{TRASH_PATH}/{path}"


def _processed_path_for(path: str) -> str:
    if path.startswith(f"{TRASH_PATH}/"):
        return path[len(f"{TRASH_PATH}/") :]
    return path


def _parse_iso_datetime(value: object) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


async def move_to_trash(path: str) -> tuple[str, datetime, datetime]:
    """Move ``path`` to the trash and return new path with timestamps."""

    _detect_media_type(path)
    if path.startswith(f"{TRASH_PATH}/"):
        if not await storage.file_exists(path, BUCKET_MAIN):
            raise RuntimeError(f"Trashed object not found: {path}")
        meta = await storage.get_submission_metadata(path) or {}
        trashed_at = _parse_iso_datetime(meta.get("trashed_at"))
        expires_at = _parse_iso_datetime(meta.get("trash_expires_at"))
        if trashed_at is None or expires_at is None:
            trashed_at = now_utc()
            expires_at = trashed_at + timedelta(hours=CONFIG.trash.retention_hours)
            await storage.update_submission_metadata(
                path,
                trashed_at=trashed_at.isoformat(),
                trash_expires_at=expires_at.isoformat(),
            )
        await add_trashed_post(path, int(expires_at.timestamp()))
        return path, trashed_at, expires_at

    processed_path = path
    trash_path = _trash_path_for(processed_path)

    moved = await storage.move_file(processed_path, trash_path, BUCKET_MAIN)
    if not moved:
        raise RuntimeError(f"Failed to move {processed_path} to trash")

    trashed_at = now_utc()
    expires_at = trashed_at + timedelta(hours=CONFIG.trash.retention_hours)
    await storage.update_submission_metadata(
        processed_path,
        trashed_at=trashed_at.isoformat(),
        trash_expires_at=expires_at.isoformat(),
    )
    await add_trashed_post(trash_path, int(expires_at.timestamp()))

    logger.info(f"Moved {processed_path} to trash at {trashed_at.isoformat()}")
    return trash_path, trashed_at, expires_at


async def restore_from_trash(path: str) -> str:
    """Restore ``path`` from the trash back into the processed area."""

    _detect_media_type(path)
    trash_path = _trash_path_for(path)
    processed_path = _processed_path_for(trash_path)

    moved = await storage.move_file(trash_path, processed_path, BUCKET_MAIN)
    if not moved:
        raise RuntimeError(f"Failed to restore {trash_path} from trash")

    await remove_trashed_post(trash_path)
    await storage.update_submission_metadata(
        processed_path, trashed_at=None, trash_expires_at=None
    )

    logger.info(f"Restored {processed_path} from trash")
    return processed_path


async def purge_expired_trash() -> list[str]:
    """Delete trashed objects whose retention period has expired."""

    expired = await get_expired_trashed_posts()
    removed: list[str] = []
    for path in expired:
        try:
            _detect_media_type(path)
            deleted = await storage.delete_file(path, BUCKET_MAIN)
            if not deleted:
                logger.error(
                    f"Failed to delete expired trash item from storage: {path}"
                )
                continue
            await remove_trashed_post(path)
            removed.append(path)
            logger.info(f"Purged expired trash item: {path}")
        except Exception as exc:  # pragma: no cover - best effort cleanup
            logger.error(f"Failed to purge trash item {path}: {exc}")
    return removed


async def delete_from_trash(path: str) -> None:
    """Permanently remove ``path`` from the trash."""

    _detect_media_type(path)
    trash_path = _trash_path_for(path)
    deleted = await storage.delete_file(trash_path, BUCKET_MAIN)
    if not deleted:
        raise RuntimeError(f"Failed to delete {trash_path} from trash")
    await remove_trashed_post(trash_path)
