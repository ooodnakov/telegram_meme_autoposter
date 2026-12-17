"""Handlers for user-submitted media."""

import asyncio
import os
import tempfile
import time
import uuid
import weakref
from typing import IO, Any, Awaitable, Callable, Protocol, TypedDict

from loguru import logger
from telegram import InputMediaPhoto, InputMediaVideo, Message, Update
from telegram.constants import ChatAction
from telegram.ext import Application, ContextTypes

from telegram_auto_poster.config import (
    BUCKET_MAIN,
    CONFIG,
    PHOTOS_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.media.photo import add_watermark_to_image
from telegram_auto_poster.media.video import (
    add_watermark_to_video,
    generate_video_poster,
    video_poster_object_name,
)
from telegram_auto_poster.utils.caption import extract_ocr_text
from telegram_auto_poster.utils.deduplication import (
    calculate_image_hash,
    calculate_video_hash,
    is_duplicate_hash,
)
from telegram_auto_poster.utils.general import (
    MediaError,
    MinioError,
    TelegramMediaError,
    cleanup_temp_file,
    download_from_minio,
)
from telegram_auto_poster.utils.i18n import _, resolve_locale, set_locale
from telegram_auto_poster.utils.stats import stats
from telegram_auto_poster.utils.storage import storage
from telegram_auto_poster.utils.timezone import now_utc
from telegram_auto_poster.utils.ui import approval_keyboard

# Define error constants
ERROR_MINIO_FILE_NOT_FOUND = "File not found in MinIO storage"
ERROR_MINIO_DOWNLOAD_FAILED = "Failed to download file from MinIO"
ERROR_TELEGRAM_SEND_FAILED = "Failed to send media to Telegram"
ERROR_TEMP_FILE_CREATION = "Failed to create temporary file"
ERROR_FILE_NOT_SUPPORTED = "File type not supported"
HANDLE_MEDIA_ERROR_MESSAGE = (
    "Произошла ошибка при обработке вашего сообщения. Пожалуйста, попробуйте позже."
)
MAX_RETRIES = 5
RETRY_DELAY = 1
TELEGRAM_CAPTION_LIMIT = 1024
OCR_MAX_CONCURRENCY = max(1, min(2, os.cpu_count() or 1))
MEDIA_GROUP_MAX_CONCURRENCY = 4

_ocr_semaphores: weakref.WeakKeyDictionary[
    asyncio.AbstractEventLoop, tuple[int, asyncio.Semaphore]
] = weakref.WeakKeyDictionary()
_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()


def _get_ocr_semaphore() -> asyncio.Semaphore:
    """Return the bounded OCR semaphore for the active event loop."""
    loop = asyncio.get_running_loop()
    limit = max(1, int(OCR_MAX_CONCURRENCY))
    cached = _ocr_semaphores.get(loop)
    if cached is None or cached[0] != limit:
        sem = asyncio.Semaphore(limit)
        _ocr_semaphores[loop] = (limit, sem)
        return sem
    return cached[1]


def _track_background_task(coro: Any) -> asyncio.Task[Any]:
    """Spawn and track a background task so callers/tests can drain it cleanly."""
    task: asyncio.Task[Any] = asyncio.create_task(coro)
    _BACKGROUND_TASKS.add(task)
    task.add_done_callback(_BACKGROUND_TASKS.discard)
    return task


async def drain_background_tasks() -> None:
    """Await all tracked background tasks belonging to the current event loop."""
    loop = asyncio.get_running_loop()
    while True:
        pending = [
            task
            for task in list(_BACKGROUND_TASKS)
            if not task.done() and task.get_loop() is loop
        ]
        if not pending:
            return
        await asyncio.gather(*pending, return_exceptions=True)


def _extract_local_path(value: Any) -> str | None:
    """Return ``value`` if it is a path to an existing local file, else ``None``."""
    if isinstance(value, str) and value and os.path.isfile(value):
        return value
    return None


def _metadata_stored_by_upload(
    user_metadata: dict[str, Any] | None,
    media_hash: str | None,
    group_id: str | None = None,
) -> bool:
    """Return True when upload_processed_media already persisted submission metadata."""
    meta = user_metadata or {}
    return any(
        (
            isinstance(meta.get("user_id"), int),
            isinstance(meta.get("chat_id"), int),
            isinstance(meta.get("message_id"), int),
            isinstance(meta.get("source"), str),
            isinstance(meta.get("group_id"), str),
            media_hash is not None,
            group_id is not None,
        )
    )


async def _run_background_ocr(
    object_path: str,
    image_path: str,
    languages: str,
) -> None:
    """Run OCR without blocking review delivery and persist results to Valkey."""
    try:
        async with _get_ocr_semaphore():
            ocr_result = await asyncio.to_thread(
                extract_ocr_text, image_path, languages
            )
        await storage.update_submission_metadata(
            object_path,
            ocr_text=ocr_result.text,
            ocr_status=ocr_result.status,
            ocr_error=ocr_result.error,
            ocr_checked_at=now_utc().isoformat(),
            ocr_duration_seconds=ocr_result.duration_seconds,
            ocr_languages=languages,
        )
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        logger.warning(f"Background OCR failed for {object_path}: {exc}")
        try:
            await storage.update_submission_metadata(
                object_path,
                ocr_text="",
                ocr_status="failed",
                ocr_error=str(exc),
                ocr_checked_at=now_utc().isoformat(),
                ocr_languages=languages,
            )
        except Exception as meta_exc:
            logger.warning(
                f"Failed to persist OCR error metadata for {object_path}: {meta_exc}"
            )
    finally:
        cleanup_temp_file(image_path)


def _format_source_label(source: object) -> str:
    """Format a channel or username source consistently for review headers."""
    text = str(source or "").strip()
    if not text:
        return ""
    if text.startswith("@"):
        return text
    if text.lstrip("-").isdigit():
        return f"#{text}"
    if " " not in text and "/" not in text:
        return f"@{text}"
    return text


def _format_review_header(
    custom_text: str,
    user_metadata: dict[str, Any] | None,
    media_type: str,
    *,
    group_size: int | None = None,
) -> str:
    """Build a clean human-readable review header showing origin and media type."""
    source_label = _format_source_label(
        user_metadata.get("source") if user_metadata else None
    )
    is_suggestion = bool(user_metadata and user_metadata.get("user_id"))

    if group_size is not None:
        base = _("📚 Album ({count})").format(count=group_size)
        if is_suggestion:
            return (
                f"{base} • "
                + _("🙋 Suggestion from {source}").format(source=source_label)
                if source_label
                else f"{base} • " + _("🙋 User suggestion")
            )
        if source_label:
            return f"{base} • {source_label}"
        return custom_text or base

    icon = "🎬" if media_type == "video" else "🖼"
    if is_suggestion:
        if source_label:
            return f"{icon} " + _("🙋 Suggestion from {source}").format(
                source=source_label
            )
        return f"{icon} " + _("🙋 User suggestion")
    if source_label:
        return f"{icon} " + _("📢 Channel: {source}").format(source=source_label)
    return custom_text or (
        f"{icon} " + (_("New video") if media_type == "video" else _("New photo"))
    )


def _build_review_caption(
    base_caption: str,
    suggested_caption: str,
    max_length: int = TELEGRAM_CAPTION_LIMIT,
) -> str:
    """Build a review caption capped at Telegram's limit while keeping object paths."""
    if not suggested_caption:
        return base_caption[:max_length]
    prefix = f"{base_caption}\nSuggested caption:\n"
    remaining = max_length - len(prefix)
    if remaining <= 0:
        return base_caption[:max_length]
    if len(suggested_caption) <= remaining:
        return f"{prefix}{suggested_caption}"
    if remaining <= 3:
        return f"{prefix}{suggested_caption[:remaining]}"
    return f"{prefix}{suggested_caption[: remaining - 3]}..."


def _get_message(update: Update) -> Any:
    """Return the message or effective_message for an update, or None if unavailable."""
    return getattr(update, "message", None) or getattr(
        update, "effective_message", None
    )


class MediaProcessor(Protocol):
    """Protocol for processing a single media file."""

    async def __call__(
        self,
        custom_text: str,
        input_path: str,
        original_name: str,
        bot_chat_id: str,
        application: Application,
        user_metadata: dict[str, Any] | None = ...,
        media_hash: str | None = ...,
    ) -> bool:  # pragma: no cover - signature only
        """Process the media file and send it for review."""


class MediaConfig(TypedDict):
    """Functions required to process a supported media type."""

    get_file_id: Callable[[Message], str]
    process_func: MediaProcessor


# Helper function to handle common errors and return appropriate user messages
def get_user_friendly_error_message(error: Exception) -> str:
    """Convert system errors to user-friendly messages."""
    if isinstance(error, MinioError):
        if ERROR_MINIO_FILE_NOT_FOUND in str(error):
            return "The requested media file could not be found. It might have been deleted or moved."
        else:
            return "There was a problem accessing the media storage. Please try again later."
    elif isinstance(error, TelegramMediaError):
        return "There was a problem sending the media. Please try again later."
    elif isinstance(error, FileNotFoundError):
        return "The media file could not be accessed. It might have been deleted."
    else:
        return f"An error occurred: {str(error)}"


def get_file_name(caption: str) -> str:
    """Extract the file name from a caption string."""
    return caption.split("\n")[-1]


async def handle_media_type(
    update: Update,
    context: ContextTypes.DEFAULT_TYPE,
    chat_id: int,
    media_type: str,
    file_extension: str,
    hash_function: Callable[[str], str | None],
) -> None:
    """Handle media uploads generically."""
    set_locale(resolve_locale(update))
    config = MEDIA_TYPE_CONFIG.get(media_type)
    if not config:
        raise ValueError("Unsupported media type")

    if media_type == "video":
        logger.info(f"Video from chat {chat_id} has started downloading!")

    message = _get_message(update)
    user = getattr(update, "effective_user", None)
    if message is None or user is None:
        logger.warning(
            f"Skipping {media_type} submission with missing message or user in chat {chat_id}"
        )
        return

    file_id = config["get_file_id"](message)
    process_func = config["process_func"]

    message_id = message.message_id
    user_id = user.id
    file_name = f"{media_type}_{chat_id}_{message_id}{file_extension}"
    chat = getattr(update, "effective_chat", None)
    source_name = (
        getattr(user, "username", None)
        or getattr(chat, "username", None)
        or str(user_id)
    )

    await stats.record_received(media_type)

    send_chat_action = getattr(getattr(context, "bot", None), "send_chat_action", None)
    if callable(send_chat_action):
        try:
            action = (
                ChatAction.UPLOAD_VIDEO
                if media_type == "video"
                else ChatAction.UPLOAD_PHOTO
            )
            await send_chat_action(chat_id=chat_id, action=action)
        except Exception:
            pass

    temp_path = None
    try:
        temp_file = tempfile.NamedTemporaryFile(delete=False, suffix=file_extension)
        temp_path = temp_file.name
        temp_file.close()

        start_time = time.time()
        f = await context.bot.get_file(file_id)
        await f.download_to_drive(temp_path)
        download_time = time.time() - start_time
        logger.info(
            f"{media_type.capitalize()} from chat {chat_id} has downloaded in {download_time:.2f}s"
        )

        media_hash = await asyncio.to_thread(hash_function, temp_path)
        dedup_cfg = CONFIG.deduplication
        if (
            dedup_cfg.enabled
            and media_hash
            and await asyncio.to_thread(
                is_duplicate_hash,
                media_hash,
                threshold=dedup_cfg.hamming_threshold,
            )
        ):
            logger.info(
                f"Duplicate {media_type} detected, hash: {media_hash}. Skipping."
            )
            await stats.record_rejected(
                media_type, filename=file_name, source=source_name
            )
            await message.reply_text(
                _("Этот пост уже есть в канале."),
                do_quote=True,
            )
            return

        await stats.record_submission(source_name)
        user_metadata = {
            "user_id": user_id,
            "chat_id": chat_id,
            "message_id": message_id,
            "media_type": media_type,
            "source": source_name,
        }

        processed_ok = await process_func(
            "New suggestion in bot",
            temp_path,
            file_name,
            context.bot_data["chat_id"],
            context.application,
            user_metadata=user_metadata,
            media_hash=media_hash,
        )
        if not processed_ok:
            error_message = (
                _(
                    "Произошла ошибка при обработке вашего фото. Пожалуйста, попробуйте позже."
                )
                if media_type == "photo"
                else _(
                    "Произошла ошибка при обработке вашего видео. Пожалуйста, попробуйте позже."
                )
            )
            await message.reply_text(error_message, do_quote=True)
            return

        success_message = (
            _(
                "Спасибо за вашу предложку! Мы рассмотрим её и сообщим вам, если она будет одобрена."
            )
            if media_type == "photo"
            else _(
                "Спасибо за ваше видео! Мы его рассмотрим и сообщим, если оно будет одобрено."
            )
        )

        await message.reply_text(success_message, do_quote=True)
    except Exception as e:
        logger.error(f"Error handling {media_type}: {e}")
        await stats.record_error("processing", f"Error handling {media_type}: {str(e)}")
        error_message = (
            _(
                "Произошла ошибка при обработке вашего фото. Пожалуйста, попробуйте позже."
            )
            if media_type == "photo"
            else _(
                "Произошла ошибка при обработке вашего видео. Пожалуйста, попробуйте позже."
            )
        )
        await message.reply_text(error_message, do_quote=True)
    finally:
        cleanup_temp_file(temp_path)


async def handle_photo(
    update: Update,
    context: ContextTypes.DEFAULT_TYPE,
    chat_id: int,
) -> None:
    """Handle an incoming photo message."""
    await handle_media_type(
        update,
        context,
        chat_id,
        "photo",
        ".jpg",
        calculate_image_hash,
    )


async def handle_video(
    update: Update,
    context: ContextTypes.DEFAULT_TYPE,
    chat_id: int,
) -> None:
    """Handle an incoming video message."""
    await handle_media_type(
        update,
        context,
        chat_id,
        "video",
        ".mp4",
        calculate_video_hash,
    )


async def notify_user(
    context: ContextTypes.DEFAULT_TYPE,
    user_id: int,
    message: str,
    reply_to_message_id: int | None = None,
    media_type: str | None = None,
) -> None:
    """Send a notification to a user about their submission status.

    Args:
        context: The bot context.
        user_id: The user's Telegram ID.
        message: The message to send.
        reply_to_message_id: Optional message ID to reply to.
        media_type: Optional media type for stats tracking.

    """
    try:
        if reply_to_message_id and user_id:
            await context.bot.send_message(
                chat_id=user_id,
                text=message,
                reply_to_message_id=reply_to_message_id,
            )
        else:
            await context.bot.send_message(chat_id=user_id, text=message)
        logger.info(
            f"Sent notification to user {user_id} with reply_to {reply_to_message_id}"
        )
    except Exception as e:
        logger.error(f"Failed to send notification to user {user_id}: {e}")
        await stats.record_error("telegram", f"Failed to notify user: {str(e)}")


async def _send_to_review(
    processed_name: str,
    path_prefix: str,
    extension: str,
    send_func: Callable[[IO[bytes], str, object], Awaitable[Message]],
    user_metadata: dict[str, Any] | None,
    media_hash: str | None,
    media_type: str,
    application: Application,
    *,
    local_path: str | None = None,
    metadata_already_stored: bool = False,
) -> bool:
    """Send processed media to the review channel.

    Args:
        processed_name: Name of the processed object in storage.
        path_prefix: MinIO path prefix for the media type.
        extension: File extension of the processed media.
        send_func: Coroutine used to send the media to Telegram.
        user_metadata: Optional metadata about the original submitter.
        media_hash: Optional deduplication hash.
        media_type: Type of media being handled.
        local_path: Optional path to the locally processed media file. When
            provided, avoids re-downloading the object from MinIO.
        metadata_already_stored: When ``True``, skips redundant
            ``store_submission_metadata`` already persisted during upload.

    Returns:
        ``True`` if the media was sent successfully.

    """
    bot_data = getattr(application, "bot_data", None) or {}
    keyboard = approval_keyboard(
        bot_data.get("target_channel_ids"),
        bot_data.get("prompt_target_channel", False),
        include_comment=bool(user_metadata and user_metadata.get("user_id")),
    )

    object_path = f"{path_prefix}/{processed_name}"
    temp_path: str | None = local_path
    cleanup_in_finally = True
    try:
        if temp_path is None:
            temp_path, _ = await download_from_minio(
                object_path, BUCKET_MAIN, extension
            )
            if temp_path is None:
                raise MinioError(f"Failed to download {object_path} from MinIO")

        caption = ""

        if user_metadata and not metadata_already_stored:
            await storage.store_submission_metadata(
                object_path,
                user_metadata.get("user_id"),
                user_metadata.get("chat_id"),
                user_metadata.get("media_type") or media_type,
                user_metadata.get("message_id"),
                media_hash=media_hash,
                group_id=user_metadata.get("group_id"),
                caption=caption,
                source=user_metadata.get("source"),
            )

        try:
            with open(temp_path, "rb") as media_file:
                msg = await send_func(media_file, caption, keyboard)
            await storage.store_review_message(object_path, msg.chat_id, msg.message_id)
            logger.info(f"New {media_type} {processed_name} in channel!")
        except Exception as e:
            logger.error(f"Failed to send {media_type} to review channel: {e}")
            await stats.record_error(
                "telegram", f"Failed to send {media_type} to review: {str(e)}"
            )
            raise TelegramMediaError(
                f"Failed to send {media_type} to review: {str(e)}"
            ) from e

        if media_type == "photo" and CONFIG.ocr.enabled:
            _track_background_task(
                _run_background_ocr(object_path, temp_path, CONFIG.ocr.languages)
            )
            cleanup_in_finally = False
    finally:
        if cleanup_in_finally:
            cleanup_temp_file(temp_path)
    return True


async def process_photo(
    custom_text: str,
    input_path: str,
    original_name: str,
    bot_chat_id: int | str,
    application: Application,
    user_metadata: dict[str, Any] | None = None,
    media_hash: str | None = None,
) -> bool:
    """Process a photo by adding watermark and sending to review bot."""
    start_time = time.time()
    local_path: str | None = None
    handed_to_review = False
    try:
        # Add watermark and upload to MinIO, retaining local file for direct send
        processed_name = f"processed_{os.path.basename(original_name)}"

        processed_result = await add_watermark_to_image(
            input_path,
            processed_name,
            user_metadata=user_metadata,
            media_hash=media_hash,
            keep_output=True,
        )
        local_path = _extract_local_path(processed_result)

        # Record processing time
        processing_time = time.time() - start_time
        await stats.record_processed("photo", processing_time)

        if local_path is None:
            # Fallback check when a mocked/custom watermark helper didn't return a local path
            file_found = False
            for i in range(MAX_RETRIES):
                if await storage.file_exists(
                    PHOTOS_PATH + "/" + processed_name, BUCKET_MAIN
                ):
                    file_found = True
                    break
                logger.warning(
                    f"Attempt {i + 1}/{MAX_RETRIES}: Processed photo not yet found in MinIO: {processed_name}. Retrying in {RETRY_DELAY}s..."
                )
                await asyncio.sleep(RETRY_DELAY)

            if not file_found:
                logger.error(
                    f"Processed photo not found in MinIO after {MAX_RETRIES} retries: {processed_name}"
                )
                await stats.record_error(
                    "processing", f"Processed photo not found: {processed_name}"
                )
                raise MinioError(
                    f"Processed photo not found in MinIO: {processed_name}"
                )

        async def _send(
            media_file: IO[bytes], caption: str, keyboard: object
        ) -> Message:
            header = _format_review_header(custom_text, user_metadata, "photo")
            full_caption = _build_review_caption(
                f"{header}\n{PHOTOS_PATH}/{processed_name}",
                caption,
            )
            return await application.bot.send_photo(
                bot_chat_id,
                media_file,
                full_caption,
                reply_markup=keyboard,
                read_timeout=60,
                write_timeout=60,
                connect_timeout=60,
                pool_timeout=60,
            )

        metadata_stored = local_path is not None and _metadata_stored_by_upload(
            user_metadata, media_hash
        )
        handed_to_review = True
        await _send_to_review(
            processed_name,
            PHOTOS_PATH,
            ".jpg",
            _send,
            user_metadata,
            media_hash,
            "photo",
            application,
            local_path=local_path,
            metadata_already_stored=metadata_stored,
        )
        return True
    except MinioError as e:
        logger.error(f"MinIO error in process_photo: {e}")
        await stats.record_error("storage", f"MinIO error: {str(e)}")
    except MediaError as e:
        logger.error(f"Media processing error in process_photo: {e}")
        await stats.record_error("processing", f"Media error: {str(e)}")
    except Exception as e:
        logger.error(f"Unexpected error in process_photo: {e}")
        await stats.record_error("processing", f"Unexpected error: {str(e)}")
    finally:
        if local_path and not handed_to_review:
            cleanup_temp_file(local_path)
    return False


async def _upload_video_poster(video_path: str, video_object_name: str) -> None:
    """Best-effort generate and upload a WebP poster for a processed video."""
    temp_poster_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".webp") as tmp_poster:
            temp_poster_path = tmp_poster.name
        generated = await generate_video_poster(video_path, temp_poster_path)
        if not generated:
            return
        poster_object = video_poster_object_name(video_object_name)
        await storage.upload_file(generated, BUCKET_MAIN, poster_object)
    except Exception as exc:
        logger.warning(
            f"Failed to generate or upload poster for {video_object_name}: {exc}"
        )
    finally:
        cleanup_temp_file(temp_poster_path)


async def process_video(
    custom_text: str,
    input_path: str,
    original_name: str,
    bot_chat_id: int | str,
    application: Application,
    user_metadata: dict[str, Any] | None = None,
    media_hash: str | None = None,
) -> bool:
    """Process a video and send to review bot."""
    start_time = time.time()
    local_path: str | None = None
    handed_to_review = False
    try:
        # Add watermark and upload to MinIO, retaining local file for direct send
        processed_name = f"processed_{os.path.basename(original_name)}"

        processed_result = await add_watermark_to_video(
            input_path,
            processed_name,
            user_metadata=user_metadata,
            media_hash=media_hash,
            keep_output=True,
        )
        local_path = _extract_local_path(processed_result)

        # Record processing time
        processing_time = time.time() - start_time
        await stats.record_processed("video", processing_time)

        if local_path is None:
            # Fallback check when a mocked/custom watermark helper didn't return a local path
            file_found = False
            for i in range(MAX_RETRIES):
                if await storage.file_exists(
                    VIDEOS_PATH + "/" + processed_name, BUCKET_MAIN
                ):
                    file_found = True
                    break
                logger.warning(
                    f"Attempt {i + 1}/{MAX_RETRIES}: Processed video not yet found in MinIO: {processed_name}. Retrying in {RETRY_DELAY}s..."
                )
                await asyncio.sleep(RETRY_DELAY)

            if not file_found:
                logger.error(
                    f"Processed video not found in MinIO after {MAX_RETRIES} retries: {processed_name}"
                )
                await stats.record_error(
                    "processing", f"Processed video not found: {processed_name}"
                )
                raise MinioError(
                    f"Processed video not found in MinIO: {processed_name}"
                )

        async def _send(
            media_file: IO[bytes], caption: str, keyboard: object
        ) -> Message:
            header = _format_review_header(custom_text, user_metadata, "video")
            full_caption = _build_review_caption(
                f"{header}\n{VIDEOS_PATH}/{processed_name}",
                caption,
            )
            return await application.bot.send_video(
                chat_id=bot_chat_id,
                video=media_file,
                caption=full_caption,
                supports_streaming=True,
                reply_markup=keyboard,
                read_timeout=60,
                write_timeout=60,
                connect_timeout=60,
                pool_timeout=60,
            )

        metadata_stored = local_path is not None and _metadata_stored_by_upload(
            user_metadata, media_hash
        )
        handed_to_review = True
        review_result, poster_result = await asyncio.gather(
            _send_to_review(
                processed_name,
                VIDEOS_PATH,
                ".mp4",
                _send,
                user_metadata,
                media_hash,
                "video",
                application,
                local_path=local_path,
                metadata_already_stored=metadata_stored,
            ),
            _upload_video_poster(input_path, f"{VIDEOS_PATH}/{processed_name}"),
            return_exceptions=True,
        )
        if isinstance(poster_result, asyncio.CancelledError):
            raise poster_result
        if isinstance(review_result, BaseException):
            raise review_result
        return True
    except MinioError as e:
        logger.error(f"MinIO error in process_video: {e}")
        await stats.record_error("storage", f"MinIO error: {str(e)}")
    except MediaError as e:
        logger.error(f"Media processing error in process_video: {e}")
        await stats.record_error("processing", f"Media error: {str(e)}")
    except Exception as e:
        logger.error(f"Unexpected error in process_video: {e}")
        await stats.record_error("processing", f"Unexpected error: {str(e)}")
    finally:
        if local_path and not handed_to_review:
            cleanup_temp_file(local_path)
    return False


def _get_video_file_id(msg: Message) -> str:
    """Return the video ``file_id`` from ``msg``."""
    if msg.video is None:
        raise ValueError("Message does not contain a video")
    return msg.video.file_id


MEDIA_TYPE_CONFIG: dict[str, MediaConfig] = {
    "photo": {
        "get_file_id": lambda msg: msg.photo[-1].file_id,
        "process_func": process_photo,
    },
    "video": {
        "get_file_id": _get_video_file_id,
        "process_func": process_video,
    },
}


async def process_media_group(
    custom_text: str,
    media_files: list[tuple[str, str, str]],
    bot_chat_id: int | str,
    application: Application,
    user_metadata: dict[str, Any] | None = None,
    media_hashes: dict[str, str | None] | None = None,
) -> bool:
    """Process a list of media files concurrently and send as a media group."""
    processed: list[tuple[str, str, str | None]] = []
    pending_local_paths: set[str] = set()
    poster_tasks: list[asyncio.Task[None]] = []
    completed_ok = False
    group_id = uuid.uuid4().hex
    media_config = {
        "photo": (add_watermark_to_image, PHOTOS_PATH, ".jpg", InputMediaPhoto),
        "video": (add_watermark_to_video, VIDEOS_PATH, ".mp4", InputMediaVideo),
    }

    try:
        sem = asyncio.Semaphore(max(1, int(MEDIA_GROUP_MAX_CONCURRENCY)))

        async def _process_item(
            input_path: str, original_name: str, media_type: str
        ) -> tuple[str, str, str | None]:
            async with sem:
                processed_name = f"processed_{os.path.basename(original_name)}"
                watermark_func, _, _, _ = media_config[media_type]
                start_time = time.time()
                item_hash = (media_hashes or {}).get(original_name) or (
                    media_hashes or {}
                ).get(os.path.basename(original_name))
                wm_result = await watermark_func(
                    input_path,
                    processed_name,
                    user_metadata=user_metadata,
                    media_hash=item_hash,
                    group_id=group_id,
                    keep_output=True,
                )
                local_path = _extract_local_path(wm_result)
                if local_path is not None:
                    pending_local_paths.add(local_path)
                if media_type == "video":
                    poster_tasks.append(
                        asyncio.create_task(
                            _upload_video_poster(
                                input_path, f"{VIDEOS_PATH}/{processed_name}"
                            )
                        )
                    )
                processing_time = time.time() - start_time
                await stats.record_processed(media_type, processing_time)
                return processed_name, media_type, local_path

        results = await asyncio.gather(
            *(
                _process_item(input_path, original_name, media_type)
                for input_path, original_name, media_type in media_files
            ),
            return_exceptions=True,
        )
        for item in results:
            if isinstance(item, BaseException):
                raise item
            processed.append(item)

        sent_paths: list[str] = []
        if processed:
            # Send per chunk (max 10 items; single-item chunks use send_photo/send_video)
            for i in range(0, len(processed), 10):
                chunk_specs = processed[i : i + 10]
                chunk_temp_files: list[tuple[str, IO[bytes]]] = []
                chunk_items: list[tuple[str, str, str, object, IO[bytes]]] = []
                try:
                    for processed_name, media_type, local_path in chunk_specs:
                        _, path_prefix, extension, _media_cls = media_config[media_type]
                        object_path = f"{path_prefix}/{processed_name}"
                        if local_path is not None:
                            temp_path: str | None = local_path
                            pending_local_paths.discard(local_path)
                        else:
                            temp_path, _ = await download_from_minio(
                                object_path, BUCKET_MAIN, extension
                            )
                            if temp_path is None:
                                raise MinioError(
                                    f"Failed to download {object_path} from MinIO"
                                )
                        try:
                            fh = open(temp_path, "rb")
                        except Exception:
                            cleanup_temp_file(temp_path)
                            raise
                        chunk_temp_files.append((temp_path, fh))
                        im: InputMediaPhoto | InputMediaVideo
                        if media_type == "photo":
                            im = InputMediaPhoto(fh)
                        else:
                            im = InputMediaVideo(fh, supports_streaming=True)
                        chunk_items.append(
                            (processed_name, object_path, media_type, im, fh)
                        )

                    try:
                        if len(chunk_items) == 1:
                            _, object_path, media_type, _im, fh = chunk_items[0]
                            fh.seek(0)
                            if media_type == "photo":
                                await application.bot.send_photo(
                                    chat_id=bot_chat_id,
                                    photo=fh,
                                    read_timeout=60,
                                    write_timeout=60,
                                    connect_timeout=60,
                                    pool_timeout=60,
                                )
                            else:
                                await application.bot.send_video(
                                    chat_id=bot_chat_id,
                                    video=fh,
                                    supports_streaming=True,
                                    read_timeout=60,
                                    write_timeout=60,
                                    connect_timeout=60,
                                    pool_timeout=60,
                                )
                            sent_paths.append(object_path)
                        else:
                            media_group = [im for _, _, _, im, _ in chunk_items]
                            await application.bot.send_media_group(
                                chat_id=bot_chat_id,
                                media=media_group,
                                read_timeout=60,
                                write_timeout=60,
                                connect_timeout=60,
                                pool_timeout=60,
                            )
                            sent_paths.extend(
                                object_path for _, object_path, _, _, _ in chunk_items
                            )
                    except Exception as e:
                        logger.error(
                            f"Failed to send media group to review channel: {e}"
                        )
                        await stats.record_error(
                            "telegram", f"Failed to send media group: {str(e)}"
                        )
                        raise
                finally:
                    for temp_path, handle in chunk_temp_files:
                        try:
                            handle.close()
                        finally:
                            cleanup_temp_file(temp_path)

            # Send the summary message with keyboard for approval actions
            bot_data = getattr(application, "bot_data", None) or {}
            keyboard = approval_keyboard(
                bot_data.get("target_channel_ids"),
                bot_data.get("prompt_target_channel", False),
                include_comment=bool(user_metadata and user_metadata.get("user_id")),
            )
            header = _format_review_header(
                custom_text, user_metadata, "group", group_size=len(sent_paths)
            )
            summary_text = f"{header}\n" + "\n".join(sent_paths)
            summary_msg = await application.bot.send_message(
                chat_id=bot_chat_id,
                text=summary_text,
                reply_markup=keyboard,
                read_timeout=60,
                write_timeout=60,
                connect_timeout=60,
                pool_timeout=60,
            )
            summary_chat_id = getattr(summary_msg, "chat_id", None)
            summary_message_id = getattr(summary_msg, "message_id", None)
            if summary_chat_id is not None and summary_message_id is not None:
                for object_path in sent_paths:
                    await storage.store_review_message(
                        object_path, summary_chat_id, summary_message_id
                    )
            logger.info(
                "New media group in review chat (album): {}".format(
                    ", ".join(sent_paths)
                )
            )
        completed_ok = True
        return True
    except Exception as e:
        logger.error(f"Failed to process media group: {e}")
        await stats.record_error("processing", f"Media group error: {str(e)}")
    finally:
        if poster_tasks:
            if not completed_ok:
                for task in poster_tasks:
                    if not task.done():
                        task.cancel()
            await asyncio.gather(*poster_tasks, return_exceptions=True)
        for leftover_path in list(pending_local_paths):
            cleanup_temp_file(leftover_path)
    return False


async def handle_media(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle media uploads from users."""
    set_locale(resolve_locale(update))
    message = _get_message(update)
    chat = getattr(update, "effective_chat", None)
    try:
        if chat is None:
            logger.warning("Ignoring media update without effective_chat")
            return
        chat_id = chat.id
        if message and getattr(message, "photo", None):
            await handle_photo(update, context, chat_id)
        elif message and getattr(message, "video", None):
            await handle_video(update, context, chat_id)
        else:
            logger.warning(f"Unsupported media type from chat {chat_id}")
    except Exception as e:
        logger.error(f"Error in handle_media: {e}")
        await stats.record_error("processing", f"Error handling media: {str(e)}")
        error_text = _(HANDLE_MEDIA_ERROR_MESSAGE)

        if message is not None:
            await message.reply_text(error_text, do_quote=True)
        elif chat is not None:
            await context.bot.send_message(chat_id=chat.id, text=error_text)
        else:
            logger.warning(
                "Cannot send error reply in handle_media: both update.message and "
                "update.effective_chat are missing"
            )


async def handle_unsupported_message(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Guide users in private chats who send unsupported content instead of photo/video."""
    del context
    chat = getattr(update, "effective_chat", None)
    if getattr(chat, "type", None) != "private":
        return
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    await message.reply_text(
        _(
            "Отправьте фото или видео (как медиа, не файлом), чтобы предложить мем в канал. "
            "Для справки нажмите /help."
        ),
        do_quote=True,
    )
