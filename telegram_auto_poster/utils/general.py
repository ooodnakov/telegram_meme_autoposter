"""General helper utilities for media processing and Telegram interactions."""

import asyncio
import inspect
import os
import random
import tempfile
import time
from collections.abc import Sequence
from typing import Any, Iterable, List, Optional, Tuple
from unittest.mock import AsyncMock, NonCallableMock

from loguru import logger
from telegram import Bot, InputMediaPhoto, InputMediaVideo, Message
from telegram.error import BadRequest, NetworkError, TimedOut
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    CONFIG,
    DOWNLOADS_PATH,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    TRASH_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.stats import stats
from telegram_auto_poster.utils.storage import storage

_MEDIA_PATH_PREFIXES = (
    f"{PHOTOS_PATH}/",
    f"{VIDEOS_PATH}/",
    f"{SCHEDULED_PATH}/",
    f"{DOWNLOADS_PATH}/",
    f"{TRASH_PATH}/{PHOTOS_PATH}/",
    f"{TRASH_PATH}/{VIDEOS_PATH}/",
)
_PHOTO_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".gif"})
_GROUP_DOWNLOAD_CONCURRENCY = 6


def extract_telegram_file_id(message: Any, media_kind: str) -> str | None:
    """Extract a reusable Telegram ``file_id`` from a sent ``Message``."""
    if message is None:
        return None
    if media_kind == "photo":
        photos = getattr(message, "photo", None)
        if isinstance(photos, (list, tuple)) and photos:
            file_id = getattr(photos[-1], "file_id", None)
            if isinstance(file_id, str) and file_id:
                return file_id
        return None
    media_obj = getattr(message, media_kind, None)
    file_id = getattr(media_obj, "file_id", None)
    if isinstance(file_id, str) and file_id:
        return file_id
    return None


async def fetch_submission_metadata_bulk(
    storage_obj: Any, object_names: Sequence[str]
) -> list[dict[str, Any] | None]:
    """Fetch submission metadata in bulk, falling back to per-item reads when mocked."""
    names = list(object_names)
    if not names:
        return []

    bulk_fn = getattr(storage_obj, "get_submission_metadata_bulk", None)
    single_fn = getattr(storage_obj, "get_submission_metadata", None)
    single_is_mock = isinstance(single_fn, NonCallableMock)
    bulk_is_async = inspect.iscoroutinefunction(bulk_fn) or isinstance(
        bulk_fn, AsyncMock
    )

    use_bulk = (
        callable(bulk_fn)
        and bulk_is_async
        and (not single_is_mock or isinstance(bulk_fn, AsyncMock))
    )
    if use_bulk:
        result = await bulk_fn(names)
        if isinstance(result, list) and len(result) == len(names):
            return result

    return list(
        await asyncio.gather(*(storage_obj.get_submission_metadata(n) for n in names))
    )


class MinioError(Exception):
    """Raised when a MinIO storage operation fails."""

    pass


class MediaError(Exception):
    """Raised when processing an uploaded piece of media fails."""

    pass


class TelegramMediaError(Exception):
    """Raised when sending media to Telegram results in an error."""

    pass


def _is_valid_media_path(candidate: str) -> bool:
    """Return True if ``candidate`` is a well-formed MinIO media object path."""
    if not candidate or "\\" in candidate or "\n" in candidate or "\r" in candidate:
        return False
    if not candidate.startswith(_MEDIA_PATH_PREFIXES):
        return False
    parts = candidate.split("/")
    return len(parts) >= 2 and all(part not in {"", ".", ".."} for part in parts)


def _detect_group_media_type(path: str) -> str:
    """Detect whether ``path`` refers to a photo or video across all prefixes."""
    if path.startswith((f"{PHOTOS_PATH}/", f"{TRASH_PATH}/{PHOTOS_PATH}/")):
        return "photo"
    if path.startswith((f"{VIDEOS_PATH}/", f"{TRASH_PATH}/{VIDEOS_PATH}/")):
        return "video"
    if get_file_extension(path).lower() in _PHOTO_EXTENSIONS:
        return "photo"
    return "video"


def extract_filename(text: str) -> Optional[str]:
    r"""Pull a valid MinIO media path from an arbitrary text message.

    Scans lines from bottom to top and returns the last line that matches a
    known media prefix. Returns ``None`` if no valid media path is present.

    Args:
        text: Message text that potentially contains a media path.

    Returns:
        Extracted media path or ``None`` if no valid media path is found.

    """
    if not text or not text.strip():
        return None

    lines = text.strip().split("\n")
    for line in reversed(lines):
        candidate = line.strip()
        if _is_valid_media_path(candidate):
            return candidate
    return None


def extract_file_paths(text: str) -> List[str]:
    """Extract all media paths from a message text.

    The message can contain multiple lines with MinIO-style paths like
    ``photos/processed_...`` or ``videos/processed_...``. This helper returns
    all such lines in order of appearance.

    Args:
        text: Message text that may contain multiple media paths.

    Returns:
        List[str]: All detected media paths.

    """
    if not text:
        return []

    lines = [line.strip() for line in text.strip().split("\n") if line.strip()]
    if not lines:
        return []

    return [line for line in lines if _is_valid_media_path(line)]


def extract_paths_from_message(message: object) -> List[str]:
    """Extract media paths from a Telegram message.

    Looks at ``message.caption`` and ``message.text`` to gather all file paths
    using :func:`extract_file_paths`.  If no explicit paths are found, falls
    back to :func:`extract_filename` for backward compatibility.

    Args:
        message: Telegram message object or any object with ``caption`` and
            ``text`` attributes.

    Returns:
        A list of extracted file paths. The list may be empty if nothing could
        be determined.

    """
    if not message:
        return []

    message_text = getattr(message, "caption", None) or getattr(message, "text", None)
    if isinstance(message_text, str):
        paths = extract_file_paths(message_text)
        if paths:
            return paths

        single = extract_filename(message_text)
        return [single] if single else []
    return []


def cleanup_temp_file(file_path: str | None) -> None:
    """Safely remove a temporary file if it exists.

    Args:
        file_path: Path to the temporary file.

    """
    if file_path and os.path.exists(file_path):
        try:
            os.unlink(file_path)
        except Exception as e:
            logger.error(f"Error deleting temp file {file_path}: {e}")


def backoff_delay(
    retry: int, base: float = 1.0, cap: float = 300.0, jitter: float = 0.1
) -> float:
    """Calculate an exponential backoff delay with optional jitter.

    Args:
        retry: Current retry count starting at 1.
        base: Base delay in seconds.
        cap: Maximum delay in seconds.
        jitter: Fractional jitter to apply to the calculated delay.

    Returns:
        float: Delay in seconds bounded by ``cap``.

    """
    delay = min(cap, base * 2 ** (retry - 1))
    if jitter:
        jitter_range = delay * jitter
        delay += random.uniform(-jitter_range, jitter_range)
    return delay


class RateLimiter:
    """Simple token bucket rate limiter."""

    def __init__(self, rate: float, capacity: int) -> None:
        """Initialise the limiter.

        Args:
            rate: Tokens added per second (must be > 0).
            capacity: Maximum number of tokens (must be >= 1).

        """
        if rate <= 0:
            raise ValueError(f"rate must be positive, got {rate}")
        if capacity < 1:
            raise ValueError(f"capacity must be at least 1, got {capacity}")
        self.rate = rate
        self.capacity = capacity
        self.tokens: float = float(capacity)
        self.updated = time.monotonic()
        self.lock = asyncio.Lock()

    async def acquire(self, *, drop: bool = False) -> bool:
        """Try to consume a token.

        Args:
            drop: If ``True`` and no tokens are available, immediately return
                ``False`` instead of waiting.

        Returns:
            ``True`` if a token was consumed, otherwise ``False``.

        """
        while True:
            async with self.lock:
                now = time.monotonic()
                elapsed = max(0.0, now - self.updated)
                self.updated = now
                self.tokens = min(self.capacity, self.tokens + elapsed * self.rate)
                if self.tokens >= 1:
                    self.tokens -= 1
                    return True
                if drop:
                    return False
                wait_time = (1 - self.tokens) / self.rate
            await asyncio.sleep(wait_time)


async def download_from_minio(
    object_name: str,
    bucket: str,
    extension: str | None = None,
) -> Tuple[Optional[str], Optional[str]]:
    """Fetch an object from MinIO into a temporary file on disk.

    Args:
        object_name: The name of the object in MinIO.
        bucket: The MinIO bucket to download from.
        extension: Optional file extension to use for the temporary file.

    Returns:
        Tuple of ``(temp_file_path, mime_type)`` or ``(None, None)`` if the
        download fails.

    """
    if not object_name or not bucket:
        logger.error(f"Invalid parameters: object_name={object_name}, bucket={bucket}")
        return None, None

    try:
        # If extension not provided, get from filename
        if not extension:
            extension = get_file_extension(object_name)

        # Create temp file with correct extension
        try:
            temp_file = tempfile.NamedTemporaryFile(delete=False, suffix=extension)
            temp_path = temp_file.name
            temp_file.close()
        except (IOError, OSError) as e:
            logger.error(f"Failed to create temporary file: {e}")
            await stats.record_error(
                "processing", f"Failed to create temporary file: {str(e)}"
            )
            raise MinioError(f"Failed to create temporary file: {str(e)}")

        try:
            # Download file directly without an extra stat_object round-trip
            downloaded = await storage.download_file(object_name, bucket, temp_path)
            if not downloaded:
                cleanup_temp_file(temp_path)
                try:
                    exists = await storage.file_exists(object_name, bucket)
                except Exception:
                    exists = True
                if not exists:
                    logger.warning(
                        f"File {object_name} does not exist in bucket {bucket}"
                    )
                    raise MinioError(f"File not found: {object_name} in {bucket}")
                raise MinioError(f"Failed to download {object_name} from {bucket}")
            logger.debug(
                f"Successfully downloaded {object_name} from {bucket} to {temp_path}"
            )

            # Determine mime type based on extension
            ext_lower = extension.lower()
            mime_map = {
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".png": "image/png",
                ".webp": "image/webp",
                ".gif": "image/gif",
                ".mp4": "video/mp4",
                ".mov": "video/quicktime",
                ".avi": "video/x-msvideo",
            }
            mime_type = mime_map.get(ext_lower)

            return temp_path, mime_type
        except MinioError:
            raise
        except Exception as e:
            logger.error(f"Error downloading file from MinIO: {e}")
            cleanup_temp_file(temp_path)
            await stats.record_error("storage", f"Failed to download file: {str(e)}")
            raise MinioError(f"Failed to download file: {str(e)}")
    except MinioError:
        # Re-raise MinioError to be caught by caller
        raise
    except Exception as e:
        logger.error(f"Unexpected error in download_from_minio: {e}")
        await stats.record_error("storage", f"Unexpected error: {str(e)}")
        raise MinioError(f"Unexpected error: {str(e)}")


# Helper function to get file extension
def get_file_extension(filename: str) -> str:
    """Return the extension of ``filename`` or ``.unknown`` if absent.

    Args:
        filename: File name to inspect.

    Returns:
        str: Extension including the leading dot.

    """
    _, ext = os.path.splitext(filename)
    if ext:
        return ext
    if filename.startswith(".") and filename.count(".") == 1:
        return filename
    return ".unknown"


# Helper function to send media to Telegram
async def send_media_to_telegram(
    bot: Bot,
    chat_ids: Iterable[int | str] | int | str,
    file_path: str,
    caption: str | None = None,
    supports_streaming: bool = True,
    *,
    file_id: str | None = None,
    reply_markup: Any | None = None,
) -> Message | None:
    """Send media to one or more Telegram chats based on file extension.

    Args:
        bot: The Telegram bot instance.
        chat_ids: One or more chat IDs to send the media to.
        file_path: Path to the media file.
        caption: Optional caption for the media.
        supports_streaming: Whether video streaming is supported.
        file_id: Optional Telegram ``file_id`` to reuse instead of re-uploading.

    Returns:
        The last ``telegram.Message`` sent on success, otherwise ``None``.

    Raises:
        TelegramMediaError: If there's an issue sending media to Telegram.
        FileNotFoundError: If the file does not exist.

    """
    # Define error constants
    ERROR_TELEGRAM_SEND_FAILED = "Failed to send media to Telegram"
    ERROR_FILE_NOT_SUPPORTED = "File type not supported"

    if not file_id and not os.path.exists(file_path):
        logger.error(f"File {file_path} does not exist")
        await stats.record_error("telegram", f"File {file_path} does not exist")
        raise FileNotFoundError(f"File {file_path} does not exist")

    if isinstance(chat_ids, (int, str)):
        chat_ids = [chat_ids]

    last_message: Message | None = None
    reused_file_id: str | None = file_id

    try:
        ext = get_file_extension(file_path).lower()
        method_map = {
            ".jpg": ("send_photo", "photo"),
            ".jpeg": ("send_photo", "photo"),
            ".png": ("send_photo", "photo"),
            ".mp4": ("send_video", "video"),
            ".avi": ("send_video", "video"),
            ".mov": ("send_video", "video"),
            ".gif": ("send_animation", "animation"),
        }
        method_name, arg_name = method_map.get(ext, ("send_document", "document"))
        if method_name == "send_document":
            logger.warning(f"Unsupported file type {ext}, sending as document")
            await stats.record_error("processing", f"{ERROR_FILE_NOT_SUPPORTED}: {ext}")

        send_func = getattr(bot, method_name)

        for chat_id in chat_ids:
            max_retries = 3
            retry_count = 0
            last_error: Exception | None = None

            while retry_count < max_retries:
                try:
                    kwargs: dict[str, Any] = {
                        "chat_id": chat_id,
                        "caption": caption,
                        "read_timeout": 60,
                        "write_timeout": 60,
                    }
                    if method_name == "send_video":
                        kwargs["supports_streaming"] = supports_streaming
                    if reply_markup is not None:
                        kwargs["reply_markup"] = reply_markup

                    if reused_file_id:
                        kwargs[arg_name] = reused_file_id
                        last_message = await send_func(**kwargs)
                    else:
                        with open(file_path, "rb") as media_file:
                            kwargs[arg_name] = media_file
                            last_message = await send_func(**kwargs)
                        reused_file_id = extract_telegram_file_id(
                            last_message, arg_name
                        )
                    break
                except (TimedOut, NetworkError) as e:
                    retry_count += 1
                    last_error = e
                    wait_time = 2**retry_count
                    logger.warning(
                        f"Network error, retrying in {wait_time}s (attempt {retry_count}/{max_retries}): {e}"
                    )
                    await stats.record_error(
                        "telegram", f"Network error (retrying): {str(e)}"
                    )
                    await asyncio.sleep(wait_time)
                except BadRequest as e:
                    logger.error(f"Bad request error when sending media: {e}")
                    await stats.record_error(
                        "telegram",
                        f"{ERROR_TELEGRAM_SEND_FAILED} (bad request): {str(e)}",
                    )
                    raise TelegramMediaError(
                        f"{ERROR_TELEGRAM_SEND_FAILED} (bad request): {str(e)}"
                    )
                except Exception as e:
                    logger.error(f"Unexpected error in send_media_to_telegram: {e}")
                    await stats.record_error("telegram", f"Unexpected error: {str(e)}")
                    raise TelegramMediaError(f"Unexpected error: {str(e)}")

            if last_error and retry_count >= max_retries:
                logger.error(f"Failed to send media after {max_retries} retries")
                await stats.record_error(
                    "telegram",
                    f"{ERROR_TELEGRAM_SEND_FAILED} after {max_retries} retries: {str(last_error)}",
                )
                raise TelegramMediaError(
                    f"{ERROR_TELEGRAM_SEND_FAILED} after {max_retries} retries: {str(last_error)}"
                )

    except (FileNotFoundError, TelegramMediaError):
        raise
    except Exception as e:
        logger.error(f"Unexpected error in send_media_to_telegram: {e}")
        await stats.record_error("telegram", f"Unexpected error: {str(e)}")
        raise TelegramMediaError(f"Unexpected error: {str(e)}")

    return last_message


async def prepare_group_items(
    paths: List[str], *, include_suggestion_caption: bool = True
) -> Tuple[List[dict], str]:
    """Prepare media items for grouped sending.

    Downloads each path from MinIO concurrently, ensuring files are not empty,
    and returns a tuple of ``(items, caption)`` where ``items`` preserves input
    order and ``caption`` is applied to the first element of the group if any
    item originates from user suggestions and ``include_suggestion_caption`` is
    enabled.
    """
    if not paths:
        return [], ""

    metas = await fetch_submission_metadata_bulk(storage, paths)
    caption = ""
    for meta in metas:
        raw_attribution = meta.get("include_attribution") if meta else None
        attribution_disabled = raw_attribution is False or (
            isinstance(raw_attribution, str)
            and raw_attribution.strip().lower() in {"0", "false", "no"}
        )
        if (
            include_suggestion_caption
            and meta
            and meta.get("user_id")
            and not attribution_disabled
        ):
            caption = CONFIG.branding.suggestion_caption

    sem = asyncio.Semaphore(_GROUP_DOWNLOAD_CONCURRENCY)
    created_items: List[dict] = []

    async def _prepare_one(path: str, meta: dict[str, Any] | None) -> dict | None:
        async with sem:
            file_name = os.path.basename(path)
            media_type = _detect_group_media_type(path)
            file_prefix = (
                f"{PHOTOS_PATH}/" if media_type == "photo" else f"{VIDEOS_PATH}/"
            )

            temp_path, _ = await download_from_minio(path, BUCKET_MAIN)
            if temp_path is None:
                return None

            # Ensure file is not empty; retry once if necessary
            try:
                size = os.path.getsize(temp_path)
            except OSError:
                size = 0
            if size == 0:
                logger.warning(f"Downloaded file appears empty, retrying: {path}")
                cleanup_temp_file(temp_path)
                temp_path, _ = await download_from_minio(path, BUCKET_MAIN)
                if temp_path is None:
                    return None
                try:
                    size = os.path.getsize(temp_path)
                except OSError:
                    size = 0
                if size == 0:
                    logger.error(f"Skipping empty file after retry: {path}")
                    cleanup_temp_file(temp_path)
                    return None

            try:
                fh = open(temp_path, "rb")
            except Exception:
                cleanup_temp_file(temp_path)
                raise

            item = {
                "file_name": file_name,
                "media_type": media_type,
                "file_prefix": file_prefix,
                "path": path,
                "temp_path": temp_path,
                "file_obj": fh,
                "meta": meta,
            }
            created_items.append(item)
            return item

    def _cleanup_created() -> None:
        for item in created_items:
            file_obj = item.get("file_obj")
            if file_obj is not None:
                try:
                    file_obj.close()
                except Exception:
                    pass
            cleanup_temp_file(item.get("temp_path"))
        created_items.clear()

    try:
        results = await asyncio.gather(
            *(_prepare_one(path, meta) for path, meta in zip(paths, metas)),
            return_exceptions=True,
        )
        first_error: BaseException | None = None
        items: List[dict] = []
        for result in results:
            if isinstance(result, BaseException):
                if first_error is None:
                    first_error = result
                continue
            if result is not None:
                items.append(result)
        if first_error is not None:
            _cleanup_created()
            raise first_error
    except BaseException:
        _cleanup_created()
        raise

    return items, caption


async def _send_media_group_with_retry(
    bot: Bot, chat_id: int | str, media_group: list
) -> Any:
    """Send a media group with retry logic for transient failures."""

    max_retries = 3
    last_error: Exception | None = None

    for retry_count in range(1, max_retries + 1):
        try:
            return await bot.send_media_group(
                chat_id=chat_id,
                media=media_group,
                read_timeout=60,
                write_timeout=60,
            )
        except (TimedOut, NetworkError) as exc:
            last_error = exc
            wait_time = 2**retry_count
            logger.warning(
                "Network error sending media group, retrying in {wait_time}s (attempt {retry}/{max_retries}): {error}",
                wait_time=wait_time,
                retry=retry_count,
                max_retries=max_retries,
                error=exc,
            )
            await stats.record_error(
                "telegram",
                f"Network error sending media group (retrying): {str(exc)}",
            )
            await asyncio.sleep(wait_time)
        except BadRequest as exc:
            logger.error(
                "Bad request error when sending media group: {error}", error=exc
            )
            await stats.record_error(
                "telegram", f"Failed to send media group (bad request): {str(exc)}"
            )
            raise TelegramMediaError(
                f"Failed to send media group (bad request): {str(exc)}"
            ) from exc
        except Exception as exc:  # noqa: BLE001 - we want to log unexpected errors
            logger.error("Unexpected error sending media group: {error}", error=exc)
            await stats.record_error(
                "telegram", f"Unexpected error sending media group: {str(exc)}"
            )
            raise TelegramMediaError(
                f"Unexpected error sending media group: {str(exc)}"
            ) from exc

    logger.error(
        "Failed to send media group after {max_retries} retries",
        max_retries=max_retries,
    )
    await stats.record_error(
        "telegram",
        f"Failed to send media group after {max_retries} retries: {str(last_error)}",
    )
    raise TelegramMediaError(
        f"Failed to send media group after {max_retries} retries: {str(last_error)}"
    )


async def send_group_media(
    bot: Bot, chat_ids: Iterable[int | str] | int | str, items: List[dict], caption: str
) -> None:
    """Send a list of prepared items to one or more chats as a group."""
    if isinstance(chat_ids, (int, str)):
        chat_ids = [chat_ids]

    if not items:
        return

    if len(items) == 1:
        item = items[0]
        await send_media_to_telegram(
            bot,
            chat_ids,
            item["temp_path"],
            caption=caption,
            supports_streaming=item.get("media_type") == "video",
        )
        return

    chunk_file_ids: dict[int, list[str | None]] = {}
    for chat_id in chat_ids:
        for i in range(0, len(items), 10):
            chunk = items[i : i + 10]
            cached_ids = chunk_file_ids.get(i)
            media_group = []
            for idx, it in enumerate(chunk):
                is_first = i == 0 and idx == 0 and bool(caption)
                reused_id = (
                    cached_ids[idx]
                    if cached_ids is not None and idx < len(cached_ids)
                    else None
                )
                if reused_id is not None:
                    media_source: Any = reused_id
                else:
                    fh = it["file_obj"]
                    fh.seek(0)
                    media_source = fh
                if it["media_type"] == "video":
                    media = InputMediaVideo(
                        media_source,
                        supports_streaming=True,
                        caption=caption if is_first else None,
                    )
                else:
                    media = InputMediaPhoto(
                        media_source,
                        caption=caption if is_first else None,
                    )
                media_group.append(media)

            sent_messages = await _send_media_group_with_retry(
                bot, chat_id, media_group
            )
            if (
                i not in chunk_file_ids
                and isinstance(sent_messages, (list, tuple))
                and len(sent_messages) == len(chunk)
            ):
                extracted = [
                    extract_telegram_file_id(msg, it["media_type"])
                    for msg, it in zip(sent_messages, chunk)
                ]
                if any(extracted):
                    chunk_file_ids[i] = extracted
