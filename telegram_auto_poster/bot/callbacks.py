"""Callback handlers and helpers for Telegram bot interactions."""

import asyncio
import datetime
import os
from collections.abc import Iterable
from typing import Any, cast

from loguru import logger
from telegram import (
    Bot,
    CallbackQuery,
    InaccessibleMessage,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
    Update,
)
from telegram.error import BadRequest, TelegramError
from telegram.ext import ContextTypes

import telegram_auto_poster.utils.db as db
from telegram_auto_poster.bot.handlers import (
    get_user_friendly_error_message,
    notify_user,
)
from telegram_auto_poster.bot.permissions import check_callback_admin_rights
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    CONFIG,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.deduplication import (
    add_approved_hash,
    calculate_image_hash,
    calculate_video_hash,
)
from telegram_auto_poster.utils.general import (
    MinioError,
    TelegramMediaError,
    cleanup_temp_file,
    download_from_minio,
    extract_paths_from_message,
    prepare_group_items,
    send_group_media,
    send_media_to_telegram,
)
from telegram_auto_poster.utils.i18n import (
    _ as i18n_,
)
from telegram_auto_poster.utils.i18n import (
    resolve_locale,
    set_locale,
)
from telegram_auto_poster.utils.scheduler import find_next_available_slot
from telegram_auto_poster.utils.stats import stats
from telegram_auto_poster.utils.storage import storage
from telegram_auto_poster.utils.timezone import (
    UTC,
    format_display,
    get_display_tz,
    now_utc,
)
from telegram_auto_poster.utils.trash import (
    move_to_trash,
    purge_expired_trash,
    restore_from_trash,
)
from telegram_auto_poster.utils.ui import (
    CALLBACK_COMMENT,
    CALLBACK_NOTOK,
    CALLBACK_OK,
    CALLBACK_OPEN_SCHEDULE,
    CALLBACK_PUSH,
    CALLBACK_RESCHEDULE,
    CALLBACK_RESTORE,
    CALLBACK_SCHEDULE,
    CALLBACK_SEND_BATCH,
    CALLBACK_UNDO_BATCH,
    CALLBACK_UNDO_SCHEDULE,
    approval_keyboard,
    batch_result_keyboard,
    comment_enabled_from_message,
    scheduled_result_keyboard,
    trashed_keyboard,
)

_VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
_PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
_IN_FLIGHT_KEYS: set[str] = set()


def _get_query_message(query: CallbackQuery | None) -> Message | None:
    """Return an accessible :class:`Message` from ``query`` when available."""
    if query is None:
        return None
    message = query.message
    if message is None or isinstance(message, InaccessibleMessage):
        return None
    return cast(Message, message)


def _opt_int(value: object) -> int | None:
    """Return ``value`` as ``int`` when valid, else ``None``."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            return None
    return None


def _opt_float(value: object) -> float | None:
    """Return ``value`` as ``float`` when valid, else ``None``."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value)
        except ValueError:
            return None
    return None


def _opt_str(value: object) -> str | None:
    """Return ``value`` if it is a ``str``, else ``None``."""
    return value if isinstance(value, str) else None


def _opt_bool(value: object) -> bool | None:
    """Return ``value`` as ``bool`` when explicitly represented, else ``None``."""
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"1", "true", "yes"}:
            return True
        if lowered in {"0", "false", "no"}:
            return False
    return None


def _is_streaming_video(file_path: str) -> bool:
    """Check if a file is a video that supports streaming."""
    return os.path.splitext(file_path)[1].lower() in _VIDEO_EXTENSIONS


def _media_type_from_path(file_path: str) -> str:
    """Infer ``'photo'`` or ``'video'`` from extension first, then prefix."""
    ext = os.path.splitext(file_path)[1].lower()
    if ext in _VIDEO_EXTENSIONS:
        return "video"
    if ext in _PHOTO_EXTENSIONS:
        return "photo"
    return "photo" if file_path.startswith(f"{PHOTOS_PATH}/") else "video"


def _media_prefix_for_file(file_name: str) -> str:
    """Return the processed-media prefix for ``file_name`` by its extension."""
    return VIDEOS_PATH if _is_streaming_video(file_name) else PHOTOS_PATH


async def _scheduled_entries_from_message(
    message: object,
) -> list[tuple[str, int, str]]:
    """Return ``(file_path, timestamp, file_name)`` entries listed in a message.

    Scheduling confirms with lines in the form ``file_name → display time``.
    Matching those names against the schedule keeps the buttons working even
    after the list was re-rendered.
    """
    text = getattr(message, "caption", None) or getattr(message, "text", None) or ""
    scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
    scheduled = {
        os.path.basename(path): (path, int(timestamp))
        for path, timestamp in scheduled_posts
    }
    entries: list[tuple[str, int, str]] = []
    for line in text.splitlines():
        if "→" not in line:
            continue
        name = line.split("→", 1)[0].strip()
        entry = scheduled.get(name)
        if entry is not None:
            entries.append((entry[0], entry[1], name))
    return entries


def _scheduled_summary(entries: list[tuple[int, str]]) -> str:
    """Render the confirmation text for ``(timestamp, file_name)`` entries."""
    lines = [
        f"{name} → {format_display(datetime.datetime.fromtimestamp(ts, tz=UTC))}"
        for ts, name in entries
    ]
    return "Scheduled posts:\n" + "\n".join(lines)


def _translated_media_type(media_type: str) -> str:
    """Return a Russian label for ``media_type``."""
    return "фото" if media_type == "photo" else "видео"


def _claim_moderation_keys(keys: Iterable[str]) -> list[str] | None:
    """Atomically claim in-flight keys; return ``None`` if any key is already active."""
    key_list = list(dict.fromkeys(k for k in keys if k))
    if not key_list:
        return []
    if any(k in _IN_FLIGHT_KEYS for k in key_list):
        return None
    _IN_FLIGHT_KEYS.update(key_list)
    return key_list


def _release_moderation_keys(keys: Iterable[str]) -> None:
    """Release previously claimed in-flight moderation keys."""
    for key in keys:
        _IN_FLIGHT_KEYS.discard(key)


def _moderation_keys_for_query(query: CallbackQuery, paths: Iterable[str]) -> list[str]:
    """Build lock keys identifying the callback message and target objects."""
    keys: list[str] = []
    message = getattr(query, "message", None)
    chat_id = getattr(message, "chat_id", None)
    message_id = getattr(message, "message_id", None)
    if chat_id is not None and message_id is not None:
        keys.append(f"msg:{chat_id}:{message_id}")
    for path in paths:
        if path:
            keys.append(f"obj:{path}")
    return keys


async def _clear_reply_markup(query: CallbackQuery) -> None:
    """Remove inline buttons immediately to prevent duplicate clicks."""
    edit_markup = getattr(query, "edit_message_reply_markup", None)
    if edit_markup is None:
        return
    try:
        await edit_markup(reply_markup=None)
    except BadRequest:
        pass
    except TelegramError as exc:
        logger.debug(f"Could not clear reply markup: {exc}")


def _resolve_indexed_target(
    items: list[str],
    idx: int,
    message: object,
) -> tuple[str | None, int | None]:
    """Resolve an indexed item while preventing out-of-bounds and concurrent shift bugs."""
    caption_path = (getattr(message, "caption", None) or "").strip()
    if caption_path:
        if 0 <= idx < len(items) and items[idx] == caption_path:
            return items[idx], idx
        if caption_path in items:
            resolved_idx = items.index(caption_path)
            return caption_path, resolved_idx
        return None, None
    if 0 <= idx < len(items):
        return items[idx], idx
    return None, None


async def _notify_submitter(
    context: ContextTypes.DEFAULT_TYPE,
    user_metadata: dict[str, Any] | None,
    media_type: str,
    template: str,
    storage_name: str,
) -> None:
    """Send a templated notification to the submitting user if possible."""
    user_id = _opt_int(user_metadata.get("user_id")) if user_metadata else None
    if user_metadata and not user_metadata.get("notified") and user_id:
        translated = _translated_media_type(media_type)
        await notify_user(
            context,
            user_id,
            template.format(translated_media_type=translated),
            reply_to_message_id=_opt_int(user_metadata.get("message_id")),
        )
        await storage.mark_notified(storage_name)
        logger.info(f"Notified user {user_id} about {storage_name}")


def _compute_media_hash(temp_path: str, media_type: str) -> str | None:
    """Return a content hash for the temporary file based on ``media_type``."""
    return (
        calculate_image_hash(temp_path)
        if media_type == "photo"
        else calculate_video_hash(temp_path)
    )


async def _add_media_hash(
    file_name: str,
    media_type: str,
    file_prefix: str,
    temp_path: str | None,
    metadata: dict[str, Any] | None,
    context_name: str,
) -> str | None:
    """Ensure ``file_name`` is present in the deduplication corpus."""
    media_hash = None
    object_path = f"{file_prefix}{file_name}" if file_prefix else file_name
    try:
        meta = metadata or await storage.get_submission_metadata(object_path)
        if meta and meta.get("hash"):
            media_hash = str(meta.get("hash"))
        else:
            if temp_path is None:
                temp_path, _ = await download_from_minio(object_path, BUCKET_MAIN)
                temp_created = True
            else:
                temp_created = False
            try:
                if temp_path is not None:
                    media_hash = await asyncio.to_thread(
                        _compute_media_hash, temp_path, media_type
                    )
            finally:
                if temp_created:
                    cleanup_temp_file(temp_path)
        if media_hash:
            await asyncio.to_thread(add_approved_hash, media_hash)
    except MinioError as _e:
        logger.warning(
            f"MinIO error while adding approved hash for {file_name} in {context_name}: {_e}"
        )
    except Exception as _e:
        logger.warning(
            f"Unexpected error when adding approved hash for {file_name} in {context_name}: {_e}"
        )
    return media_hash


async def _edit_message(
    query: CallbackQuery, text: str, *, reply_markup: InlineKeyboardMarkup | None = None
) -> None:
    """Edit ``query``'s message content (media caption or text) safely."""
    message = _get_query_message(query)
    if message is None:
        return
    has_media = bool(
        getattr(message, "caption", None) is not None
        or getattr(message, "photo", None)
        or getattr(message, "video", None)
        or getattr(message, "document", None)
        or getattr(message, "animation", None)
    )
    try:
        if has_media:
            if reply_markup is not None:
                await message.edit_caption(text, reply_markup=reply_markup)
            else:
                await message.edit_caption(text)
        else:
            if reply_markup is not None:
                await message.edit_text(text, reply_markup=reply_markup)
            else:
                await message.edit_text(text)
    except BadRequest as exc:
        if "not modified" in str(exc).lower():
            logger.debug(f"Ignoring unmodified message edit: {exc}")
            return
        raise


def _get_bot_data(context: ContextTypes.DEFAULT_TYPE) -> dict[str, Any]:
    """Safely return bot_data from context or context.application."""
    if hasattr(context, "bot_data") and isinstance(context.bot_data, dict):
        return context.bot_data
    app = getattr(context, "application", None)
    if app is not None and isinstance(getattr(app, "bot_data", None), dict):
        return app.bot_data
    return {}


async def schedule_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle scheduling a post."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_SCHEDULE} callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    paths = extract_paths_from_message(message)
    if not paths:
        return

    claimed = _claim_moderation_keys(_moderation_keys_for_query(query, paths))
    if claimed is None:
        return

    try:
        await _clear_reply_markup(query)
        now = now_utc()
        bot_data = _get_bot_data(context)
        quiet_start = bot_data.get("quiet_hours_start", 22)
        quiet_end = bot_data.get("quiet_hours_end", 10)

        scheduled_info: list[tuple[int, str]] = []  # (timestamp, file_name)

        for file_path in paths:
            file_name = os.path.basename(file_path)
            media_type = _media_type_from_path(file_path)
            file_prefix = (
                f"{PHOTOS_PATH}/"
                if file_path.startswith(f"{PHOTOS_PATH}/")
                else f"{VIDEOS_PATH}/"
            )
            src_object_name = f"{file_prefix}{file_name}"

            # 1. Find next available slot (refresh scheduled posts each time)
            scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
            next_slot = find_next_available_slot(
                now,
                scheduled_posts,
                quiet_start,
                quiet_end,
                interval_minutes=CONFIG.schedule.interval_minutes,
                jitter_minutes=CONFIG.schedule.jitter_minutes,
            )
            now = next_slot

            # 2. Add to approved dedup corpus (use stored hash or compute)
            await _add_media_hash(
                file_name,
                media_type,
                file_prefix,
                None,
                None,
                "schedule_callback",
            )

            # 3. Move file in MinIO using cache-aware move_file
            new_object_name = f"{SCHEDULED_PATH}/{file_name}"
            moved = await storage.move_file(
                src_object_name,
                new_object_name,
                bucket_name=BUCKET_MAIN,
            )
            if not moved:
                raise MinioError(
                    f"Failed to move {src_object_name} to {new_object_name}"
                )

            # 4. Add to database
            timestamp = int(next_slot.timestamp())
            await asyncio.to_thread(db.add_scheduled_post, timestamp, new_object_name)
            await stats.record_scheduled(timestamp)
            scheduled_info.append((timestamp, file_name))

        # 5. Update message (caption if media, otherwise text)
        await _edit_message(
            query,
            _scheduled_summary(scheduled_info),
            reply_markup=scheduled_result_keyboard(scheduled_info),
        )
    except Exception as e:
        logger.exception("Error in schedule_callback")
        await stats.record_error("processing", f"Error in schedule_callback: {str(e)}")
        await message.reply_text(
            i18n_("Sorry, an unexpected error occurred. Please try again later.")
        )
    finally:
        _release_moderation_keys(claimed)


async def ok_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle approval: add post to batch."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_OK} callback from user {getattr(query.from_user, 'id', None)}"
    )
    logger.debug(f"Callback data: {query.data}")

    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    paths = extract_paths_from_message(message)
    if not paths:
        return

    claimed = _claim_moderation_keys(_moderation_keys_for_query(query, paths))
    if claimed is None:
        return

    try:
        await _clear_reply_markup(query)
        approved_counts = {"photo": 0, "video": 0}
        total_batch_count = None
        batch_paths: list[str] = []
        pending_notifications: list[tuple[dict[str, Any] | None, str, str]] = []

        for file_path in paths:
            file_name = os.path.basename(file_path)
            media_type = _media_type_from_path(file_path)
            file_prefix = (
                f"{PHOTOS_PATH}/"
                if file_path.startswith(f"{PHOTOS_PATH}/")
                else f"{VIDEOS_PATH}/"
            )
            src_path = f"{file_prefix}{file_name}"

            src_meta = await storage.get_submission_metadata(src_path)
            media_hash = await _add_media_hash(
                file_name,
                media_type,
                file_prefix,
                None,
                src_meta,
                "ok_callback(batch)",
            )

            target_prefix = PHOTOS_PATH if media_type == "photo" else VIDEOS_PATH
            new_object_name = f"batch_{file_name}"
            dest_path = f"{target_prefix}/{new_object_name}"

            moved = await storage.move_file(
                src_path, dest_path, bucket_name=BUCKET_MAIN
            )
            if not moved:
                raise MinioError(f"Failed to move {src_path} to {dest_path}")

            meta_source = src_meta or {}
            if meta_source or media_hash:
                await storage.store_submission_metadata(
                    dest_path,
                    user_id=_opt_int(meta_source.get("user_id")),
                    chat_id=_opt_int(meta_source.get("chat_id")),
                    media_type=str(meta_source.get("media_type") or media_type),
                    message_id=_opt_int(meta_source.get("message_id")),
                    media_hash=media_hash or _opt_str(meta_source.get("hash")),
                    group_id=_opt_str(meta_source.get("group_id")),
                    caption=_opt_str(meta_source.get("caption")),
                    source=_opt_str(meta_source.get("source")),
                    ocr_text=_opt_str(meta_source.get("ocr_text")),
                    ocr_status=_opt_str(meta_source.get("ocr_status")),
                    ocr_error=_opt_str(meta_source.get("ocr_error")),
                    ocr_checked_at=_opt_str(meta_source.get("ocr_checked_at")),
                    ocr_duration_seconds=_opt_float(
                        meta_source.get("ocr_duration_seconds")
                    ),
                    ocr_languages=_opt_str(meta_source.get("ocr_languages")),
                    include_attribution=_opt_bool(
                        meta_source.get("include_attribution")
                    ),
                )
                if meta_source.get("notified"):
                    await storage.mark_notified(dest_path)
            await storage.delete_submission_metadata(src_path)

            batch_paths.append(dest_path)

            total_batch_count = await db.increment_batch_count()
            approved_counts[media_type] += 1
            await stats.record_added_to_batch(media_type)
            pending_notifications.append((src_meta, media_type, dest_path))

        # Update the summary message before sending submitter notifications
        summary = f"Added to batch: {approved_counts['photo']} photos, {approved_counts['video']} videos.\n"
        if total_batch_count is not None:
            summary += f"There are {total_batch_count} items in the batch."
        if batch_paths:
            summary += "\n" + "\n".join(batch_paths)
        await _edit_message(
            query,
            summary,
            reply_markup=batch_result_keyboard() if batch_paths else None,
        )

        if pending_notifications:
            await asyncio.gather(
                *(
                    _notify_submitter(
                        context,
                        user_metadata,
                        media_type,
                        "Отличные новости! Ваша {translated_media_type} публикация была одобрена и скоро будет размещена. Спасибо за ваш вклад!",
                        dest_path,
                    )
                    for user_metadata, media_type, dest_path in pending_notifications
                )
            )
    except MinioError as e:
        logger.error(f"MinIO error in ok_callback: {e}")
        await message.reply_text(get_user_friendly_error_message(e))
    except TelegramMediaError as e:
        logger.error(f"Telegram error in ok_callback: {e}")
        await message.reply_text(get_user_friendly_error_message(e))
    except Exception as e:
        logger.exception("Unexpected error in ok_callback")
        await stats.record_error("processing", f"Error in ok_callback: {str(e)}")
        await message.reply_text(
            i18n_("Sorry, an unexpected error occurred. Please try again later.")
        )
    finally:
        _release_moderation_keys(claimed)


async def comment_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Toggle whether a suggestion attribution is added on publish."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    if query is None:
        return
    logger.info(
        f"Received {CALLBACK_COMMENT} callback from user "
        f"{getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    current_enabled = (query.data or "").rsplit(":", 1)[-1] == "1"
    comment_enabled = not current_enabled
    bot_data = _get_bot_data(context)
    try:
        await query.edit_message_reply_markup(
            reply_markup=approval_keyboard(
                bot_data.get("target_channel_ids"),
                bool(bot_data.get("prompt_target_channel")),
                comment_enabled=comment_enabled,
                include_comment=True,
            )
        )
    except BadRequest as exc:
        if "not modified" in str(exc).lower():
            logger.debug(f"Ignoring unmodified markup in comment_callback: {exc}")
            return
        raise


async def push_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle direct publish of approved media."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_PUSH} callback from user {getattr(query.from_user, 'id', None)}"
    )
    logger.debug(f"Callback data: {query.data}")

    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    bot_data = _get_bot_data(context)
    target_channels = bot_data.get("target_channel_ids")
    prompt = bot_data.get("prompt_target_channel")
    data = query.data
    if prompt and data and ":" in data:
        _, selected = data.split(":", 1)
        if selected != "all":
            target_channels = [selected]

    if not target_channels:
        await message.reply_text("Target channel ID not set!")
        return

    paths = extract_paths_from_message(message)
    if not paths:
        return

    claimed = _claim_moderation_keys(_moderation_keys_for_query(query, paths))
    if claimed is None:
        return

    media_items: list[dict[str, Any]] = []
    try:
        await _clear_reply_markup(query)
        comment_enabled = comment_enabled_from_message(message)
        media_items, caption_to_send = await prepare_group_items(
            paths,
            include_suggestion_caption=comment_enabled,
        )
        if not media_items:
            await message.reply_text("No media files could be prepared.")
            return

        sent_counts = {"photo": 0, "video": 0}

        await send_group_media(
            context.bot, target_channels, media_items, caption_to_send
        )
        await stats.record_post_published(len(target_channels))

        # Post-send bookkeeping: dedup, notify, stats, then delete
        for item in media_items:
            file_name = item["file_name"]
            media_type = item["media_type"]
            file_prefix = item["file_prefix"]
            object_path = item.get("path") or f"{file_prefix}{file_name}"
            temp_path = item["temp_path"]
            user_metadata = item["meta"]

            await _add_media_hash(
                file_name,
                media_type,
                file_prefix,
                temp_path,
                user_metadata,
                "push_callback",
            )

            await _notify_submitter(
                context,
                user_metadata,
                media_type,
                "Отличные новости! Ваша {translated_media_type} публикация была одобрена и размещена в канале. Спасибо за ваш вклад!",
                object_path,
            )

            await storage.delete_file(object_path, BUCKET_MAIN)

            await stats.record_approved(
                media_type,
                filename=file_name,
                source=user_metadata.get("source") if user_metadata else None,
            )
            sent_counts[media_type] += 1

        summary = (
            f"Pushed: {sent_counts['photo']} photos, {sent_counts['video']} videos."
        )
        await _edit_message(query, summary)
        logger.info(
            f"Media group sent to channels {', '.join(map(str, target_channels))}"
        )
    except MinioError as e:
        logger.error(f"MinIO error in push_callback: {e}")
        await message.reply_text(get_user_friendly_error_message(e))
    except TelegramMediaError as e:
        logger.error(f"Telegram error in push_callback: {e}")
        await message.reply_text(get_user_friendly_error_message(e))
    except Exception as e:
        logger.error(f"Error in push_callback: {e}")
        await stats.record_error("processing", f"Error in push_callback: {str(e)}")
        await message.reply_text(f"Error sending to channel: {str(e)}")
    finally:
        for item in media_items:
            fh = item.get("file_obj")
            if fh is not None:
                try:
                    fh.close()
                except Exception:
                    pass
            cleanup_temp_file(item.get("temp_path"))
        _release_moderation_keys(claimed)


async def notok_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle rejection of media submissions."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_NOTOK} callback from user {getattr(query.from_user, 'id', None)}"
    )
    logger.debug(f"Callback data: {query.data}")

    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    paths = extract_paths_from_message(message)
    if not paths:
        return

    claimed = _claim_moderation_keys(_moderation_keys_for_query(query, paths))
    if claimed is None:
        return

    try:
        await _clear_reply_markup(query)

        trashed_entries: list[tuple[str, str, datetime.datetime]] = []
        pending_notifications: list[tuple[dict[str, Any] | None, str, str]] = []
        for file_path in paths:
            file_name = os.path.basename(file_path)
            media_type = _media_type_from_path(file_path)
            user_metadata = await storage.get_submission_metadata(file_path)
            trash_path, _trashed_at, expires_at = await move_to_trash(file_path)
            trashed_entries.append((file_name, trash_path, expires_at))

            await stats.record_rejected(
                media_type,
                filename=file_name,
                source=_opt_str(user_metadata.get("source")) if user_metadata else None,
            )
            pending_notifications.append((user_metadata, media_type, file_path))

        if trashed_entries:
            expires_display = format_display(trashed_entries[-1][2])
            text_lines = [
                f"Post moved to trash until {expires_display}",
                *[entry[1] for entry in trashed_entries],
            ]
            await _edit_message(
                query,
                "\n".join(text_lines),
                reply_markup=trashed_keyboard(),
            )

        if pending_notifications:
            await asyncio.gather(
                *(
                    _notify_submitter(
                        context,
                        user_metadata,
                        media_type,
                        "Ваша {translated_media_type} публикация была рассмотрена, но не была опубликована. Вы можете попробовать еще раз в будущем!",
                        file_path,
                    )
                    for user_metadata, media_type, file_path in pending_notifications
                )
            )
    except Exception as e:
        logger.error(f"Error in notok_callback: {e}")
        await message.reply_text(get_user_friendly_error_message(e))
    finally:
        _release_moderation_keys(claimed)


async def restore_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Restore media from the trash back into the review queue."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_RESTORE} callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    paths = extract_paths_from_message(message)
    if not paths:
        return

    claimed = _claim_moderation_keys(_moderation_keys_for_query(query, paths))
    if claimed is None:
        return

    try:
        await _clear_reply_markup(query)
        await purge_expired_trash()

        restored_paths: list[str] = []
        for path in paths:
            restored_paths.append(await restore_from_trash(path))

        bot_data = _get_bot_data(context)
        has_suggestion = False
        for path in restored_paths:
            metadata = await storage.get_submission_metadata(os.path.basename(path))
            if metadata and metadata.get("user_id"):
                has_suggestion = True
                break
        keyboard = approval_keyboard(
            bot_data.get("target_channel_ids"),
            bot_data.get("prompt_target_channel", False),
            include_comment=has_suggestion,
        )
        text_lines = ["Post restored for review", *restored_paths]
        await _edit_message(query, "\n".join(text_lines), reply_markup=keyboard)
    except Exception as e:
        logger.error(f"Error in restore_callback: {e}")
        await message.reply_text(get_user_friendly_error_message(e))
    finally:
        _release_moderation_keys(claimed)


async def unschedule_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Handle removal of scheduled posts from Redis and MinIO."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received /unschedule callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    claimed: list[str] | None = None
    try:
        data = query.data or ""
        if not data.startswith("/unschedule:"):
            await message.reply_text("Invalid request")
            return

        try:
            idx = int(data.split(":", 1)[1])
        except (ValueError, IndexError):
            await message.reply_text("Invalid request")
            return
        scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
        if not scheduled_posts or idx < 0 or idx >= len(scheduled_posts):
            await _edit_message(query, "No posts scheduled.")
            return

        file_path = scheduled_posts[idx][0]
        claimed = _claim_moderation_keys(_moderation_keys_for_query(query, [file_path]))
        if claimed is None:
            return

        # Remove from DB first
        await asyncio.to_thread(db.remove_scheduled_post, file_path)
        await stats.record_unscheduled()
        # Attempt to remove object; ignore if already missing
        if await storage.file_exists(file_path, BUCKET_MAIN):
            await storage.delete_file(file_path, BUCKET_MAIN)

        # Refresh the list inline by rebuilding the keyboard
        scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
        if not scheduled_posts:
            await _edit_message(query, "No posts scheduled.")
            return

        display_tz = get_display_tz()
        buttons = []
        for i, (path, ts) in enumerate(scheduled_posts):
            dt = datetime.datetime.fromtimestamp(int(ts), tz=UTC).astimezone(display_tz)
            label = f"{dt.strftime('%m-%d %H:%M')} • {path.split('/')[-1]}"
            buttons.append(
                [InlineKeyboardButton(text=label, callback_data=f"/unschedule:{i}")]
            )
        markup = InlineKeyboardMarkup(buttons)
        await _edit_message(
            query,
            "Choose a scheduled post to remove:",
            reply_markup=markup,
        )
    except Exception as e:
        logger.error(f"Error in unschedule_callback: {e}")
        await message.reply_text(f"Failed to remove scheduled post: {str(e)}")
    finally:
        if claimed:
            _release_moderation_keys(claimed)


async def undo_schedule_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Move a scheduled post back into the review queue."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_UNDO_SCHEDULE} callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    data = query.data or ""
    try:
        timestamp = int(data.split(":", 1)[1])
    except (ValueError, IndexError):
        await message.reply_text("Invalid request")
        return

    try:
        entries = await _scheduled_entries_from_message(message)
    except Exception as e:
        logger.exception("Error loading scheduled entries in undo_schedule_callback")
        await stats.record_error(
            "processing", f"Error in undo_schedule_callback: {str(e)}"
        )
        await message.reply_text(
            i18n_("Sorry, an unexpected error occurred. Please try again later.")
        )
        return

    entry = next((item for item in entries if item[1] == timestamp), None)
    if entry is None:
        await message.reply_text("This post is no longer scheduled.")
        return

    file_path, _, file_name = entry
    destination = f"{_media_prefix_for_file(file_name)}/{file_name}"

    claimed = _claim_moderation_keys(
        _moderation_keys_for_query(query, [file_path, destination])
    )
    if claimed is None:
        return

    try:
        # Drop the schedule row first so the periodic publisher cannot pick it up.
        await asyncio.to_thread(db.remove_scheduled_post, file_path)
        try:
            exists = await storage.file_exists(file_path, BUCKET_MAIN)
            if exists:
                moved = await storage.move_file(
                    file_path, destination, bucket_name=BUCKET_MAIN
                )
                if not moved:
                    raise MinioError(f"Failed to move {file_path} to {destination}")
        except Exception as e:
            logger.error(f"Error undoing schedule for {file_path}: {e}")
            await stats.record_error(
                "processing", f"Error in undo_schedule_callback: {str(e)}"
            )
            try:
                await asyncio.to_thread(db.add_scheduled_post, timestamp, file_path)
            except Exception:
                logger.exception(
                    f"Failed to restore schedule entry for {file_path} after undo error"
                )
            if isinstance(e, MinioError):
                await message.reply_text(get_user_friendly_error_message(e))
            else:
                await message.reply_text(
                    i18n_(
                        "Sorry, an unexpected error occurred. Please try again later."
                    )
                )
            return

        if exists and file_name.startswith("batch_"):
            await db.increment_batch_count()
        await stats.record_unscheduled()

        remaining = [item for item in entries if item[0] != file_path]
        if not exists:
            if remaining:
                await _edit_message(
                    query,
                    _scheduled_summary([(ts, name) for _, ts, name in remaining]),
                    reply_markup=scheduled_result_keyboard(
                        [(ts, name) for _, ts, name in remaining]
                    ),
                )
                await message.reply_text("This post is no longer available.")
            else:
                await _edit_message(query, "This post is no longer available.")
            return

        metadata = await storage.get_submission_metadata(destination)
        bot_data = _get_bot_data(context)
        keyboard = approval_keyboard(
            bot_data.get("target_channel_ids"),
            bool(bot_data.get("prompt_target_channel")),
            include_comment=bool(metadata and metadata.get("user_id")),
        )

        review_text = "Returned to review:\n" + destination
        if remaining:
            await _edit_message(
                query,
                _scheduled_summary([(ts, name) for _, ts, name in remaining]),
                reply_markup=scheduled_result_keyboard(
                    [(ts, name) for _, ts, name in remaining]
                ),
            )
            await message.reply_text(review_text, reply_markup=keyboard)
        else:
            await _edit_message(query, review_text, reply_markup=keyboard)
    except Exception as e:
        logger.exception("Unexpected error in undo_schedule_callback")
        await stats.record_error(
            "processing", f"Error in undo_schedule_callback: {str(e)}"
        )
        await message.reply_text(
            i18n_("Sorry, an unexpected error occurred. Please try again later.")
        )
    finally:
        _release_moderation_keys(claimed)


async def reschedule_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Prompt the admin to reply with a new time for a scheduled post."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_RESCHEDULE} callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    data = query.data or ""
    try:
        timestamp = int(data.split(":", 1)[1])
    except (ValueError, IndexError):
        await message.reply_text("Invalid request")
        return

    try:
        scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
    except Exception as e:
        logger.exception("Error in reschedule_callback")
        await stats.record_error(
            "processing", f"Error in reschedule_callback: {str(e)}"
        )
        await message.reply_text(
            i18n_("Sorry, an unexpected error occurred. Please try again later.")
        )
        return

    scheduled = {int(ts): path for path, ts in scheduled_posts}
    file_path = scheduled.get(timestamp)
    if file_path is None:
        await message.reply_text("This post is no longer scheduled.")
        return

    await message.reply_text(
        "Reply to this message with the new time:\n"
        f"{file_path}\n"
        "/schedule YYYY-MM-DD HH:MM"
    )


async def open_schedule_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Open the scheduled post browser from a confirmation message."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_OPEN_SCHEDULE} callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    try:
        scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
        if not scheduled_posts:
            await message.reply_text("No posts scheduled.")
            return

        bot_data = _get_bot_data(context)
        await send_schedule_preview(
            context.bot,
            message.chat_id,
            scheduled_posts[0][0],
            0,
            bot_data.get("target_channel_ids"),
            bool(bot_data.get("prompt_target_channel")),
        )
    except Exception as e:
        logger.error(f"Error in open_schedule_callback: {e}")
        await stats.record_error(
            "processing", f"Error in open_schedule_callback: {str(e)}"
        )
        await message.reply_text("Sorry, there was an error retrieving the schedule.")


async def undo_batch_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Move posts added to the batch back into the review queue."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_UNDO_BATCH} callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    targets: list[tuple[str, str]] = []
    for file_path in extract_paths_from_message(message):
        file_name = os.path.basename(file_path)
        if not file_name.startswith("batch_"):
            continue
        destination = f"{os.path.dirname(file_path)}/{file_name[len('batch_') :]}"
        targets.append((file_path, destination))

    if not targets:
        await message.reply_text("Nothing to undo.")
        return

    lock_paths = [p for pair in targets for p in pair]
    claimed = _claim_moderation_keys(_moderation_keys_for_query(query, lock_paths))
    if claimed is None:
        return

    restored: list[str] = []
    try:
        for file_path, destination in targets:
            if not await storage.file_exists(file_path, BUCKET_MAIN):
                continue

            metadata = await storage.get_submission_metadata(file_path)
            moved = await storage.move_file(
                file_path, destination, bucket_name=BUCKET_MAIN
            )
            if not moved:
                raise MinioError(f"Failed to move {file_path} to {destination}")

            if metadata:
                await storage.store_submission_metadata(
                    destination,
                    user_id=_opt_int(metadata.get("user_id")),
                    chat_id=_opt_int(metadata.get("chat_id")),
                    media_type=_opt_str(metadata.get("media_type")),
                    message_id=_opt_int(metadata.get("message_id")),
                    media_hash=_opt_str(metadata.get("hash")),
                    group_id=_opt_str(metadata.get("group_id")),
                    caption=_opt_str(metadata.get("caption")),
                    source=_opt_str(metadata.get("source")),
                    ocr_text=_opt_str(metadata.get("ocr_text")),
                    ocr_status=_opt_str(metadata.get("ocr_status")),
                    ocr_error=_opt_str(metadata.get("ocr_error")),
                    ocr_checked_at=_opt_str(metadata.get("ocr_checked_at")),
                    ocr_duration_seconds=_opt_float(
                        metadata.get("ocr_duration_seconds")
                    ),
                    ocr_languages=_opt_str(metadata.get("ocr_languages")),
                    include_attribution=_opt_bool(metadata.get("include_attribution")),
                )
                if metadata.get("notified"):
                    await storage.mark_notified(destination)
                await storage.delete_submission_metadata(file_path)

            await db.decrement_batch_count(1)
            restored.append(destination)

        if not restored:
            await message.reply_text("Nothing to undo.")
            return

        include_comment = False
        for path in restored:
            metadata = await storage.get_submission_metadata(path)
            if metadata and metadata.get("user_id"):
                include_comment = True
                break

        bot_data = _get_bot_data(context)
        keyboard = approval_keyboard(
            bot_data.get("target_channel_ids"),
            bool(bot_data.get("prompt_target_channel")),
            include_comment=include_comment,
        )
        await _edit_message(
            query,
            "Returned to review:\n" + "\n".join(restored),
            reply_markup=keyboard,
        )
    except MinioError as e:
        logger.error(f"MinIO error undoing batch: {e}")
        await message.reply_text(get_user_friendly_error_message(e))
    except Exception as e:
        logger.exception("Error undoing batch")
        await stats.record_error(
            "processing", f"Error in undo_batch_callback: {str(e)}"
        )
        await message.reply_text(
            i18n_("Sorry, an unexpected error occurred. Please try again later.")
        )
    finally:
        _release_moderation_keys(claimed)


async def send_batch_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Send every batch item to the configured target channels."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received {CALLBACK_SEND_BATCH} callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    bot_data = _get_bot_data(context)
    target_channels = bot_data.get("target_channel_ids")
    if not target_channels:
        await message.reply_text("Target channel ID not set!")
        return

    claimed = _claim_moderation_keys(
        [*_moderation_keys_for_query(query, []), "batch:send"]
    )
    if claimed is None:
        return

    # Imported lazily: commands.py imports this module at load time.
    from telegram_auto_poster.bot.commands import send_batch_to_channels

    try:
        await _clear_reply_markup(query)
        sent_count = await send_batch_to_channels(context, list(target_channels))
        if sent_count:
            await _edit_message(query, f"Batch sent: {sent_count} items.")
        else:
            await _edit_message(query, "No items in batch.")
    except Exception as e:
        logger.exception("Error sending batch")
        await stats.record_error("processing", f"Error sending batch: {str(e)}")
        await _edit_message(
            query,
            i18n_("Sorry, an unexpected error occurred. Please try again later."),
        )
    finally:
        _release_moderation_keys(claimed)


async def send_schedule_preview(
    bot: Bot,
    chat_id: int,
    file_path: str,
    index: int,
    target_channels: list[str] | None = None,
    prompt_channel: bool = False,
) -> Message:
    """Send a preview of a scheduled post with navigation buttons."""
    buttons = [
        [
            InlineKeyboardButton("Prev", callback_data=f"/sch_prev:{index}"),
            InlineKeyboardButton(
                "Unschedule",
                callback_data=f"/sch_unschedule:{index}",
            ),
            InlineKeyboardButton("Next", callback_data=f"/sch_next:{index}"),
        ]
    ]
    channels = target_channels or []
    if prompt_channel and len(channels) > 1:
        for ch in channels:
            buttons.append(
                [
                    InlineKeyboardButton(
                        f"Push {ch}", callback_data=f"/sch_push:{index}:{ch}"
                    )
                ]
            )
        buttons.append(
            [InlineKeyboardButton("Push all", callback_data=f"/sch_push:{index}:all")]
        )
    else:
        buttons[0].insert(
            2, InlineKeyboardButton("Push", callback_data=f"/sch_push:{index}")
        )
    markup = InlineKeyboardMarkup(buttons)

    temp_path = None
    try:
        temp_path, _ = await download_from_minio(file_path, BUCKET_MAIN)
        if temp_path is None:
            raise MinioError(f"Failed to download {file_path} from MinIO")
        message = await send_media_to_telegram(
            bot,
            chat_id,
            temp_path,
            caption=file_path,
            supports_streaming=_is_streaming_video(temp_path),
        )
        if message is None:
            raise TelegramMediaError(f"Failed to send schedule preview for {file_path}")
        await message.edit_reply_markup(reply_markup=markup)
        return message
    finally:
        cleanup_temp_file(temp_path)


async def _remove_post_and_show_next(
    query: CallbackQuery, context: ContextTypes.DEFAULT_TYPE, index: int, file_path: str
) -> None:
    """Remove a post then display the next available one."""
    await asyncio.to_thread(db.remove_scheduled_post, file_path)
    if await storage.file_exists(file_path, BUCKET_MAIN):
        await storage.delete_file(file_path, BUCKET_MAIN)

    scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
    if not scheduled_posts:
        await _edit_message(query, "No posts scheduled.")
        return

    message = _get_query_message(query)
    if message is None:
        return
    await message.delete()
    idx = min(index, len(scheduled_posts) - 1)
    next_path = scheduled_posts[idx][0]
    bot_data = _get_bot_data(context)
    await send_schedule_preview(
        context.bot,
        message.chat_id,
        next_path,
        idx,
        bot_data.get("target_channel_ids"),
        bool(bot_data.get("prompt_target_channel")),
    )


async def schedule_browser_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Handle navigation and actions for scheduled posts."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received schedule browser callback from user {getattr(query.from_user, 'id', None)}"
    )

    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    claimed: list[str] | None = None
    try:
        data = query.data or ""
        action_part, *payload_parts = data.split(":")
        action = action_part.split("_", 1)[1]
        bot_data = _get_bot_data(context)

        if action in {"prev", "next"}:
            try:
                idx = int(payload_parts[0])
            except (ValueError, IndexError):
                await message.reply_text("Invalid request")
                return
            scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
            if not scheduled_posts:
                await _edit_message(query, "No posts scheduled.")
                return

            if action == "prev":
                idx = (idx - 1) % len(scheduled_posts)
            else:
                idx = (idx + 1) % len(scheduled_posts)

            await message.delete()
            file_path = scheduled_posts[idx][0]
            await send_schedule_preview(
                context.bot,
                message.chat_id,
                file_path,
                idx,
                bot_data.get("target_channel_ids"),
                bool(bot_data.get("prompt_target_channel")),
            )
            return

        if action == "unschedule":
            try:
                idx = int(payload_parts[0])
            except (ValueError, IndexError):
                await message.reply_text("Invalid request")
                return
            scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
            scheduled_paths = [p[0] for p in scheduled_posts]
            file_path, resolved_idx = _resolve_indexed_target(
                scheduled_paths, idx, message
            )
            if file_path is None or resolved_idx is None:
                await _edit_message(query, "No posts scheduled.")
                return

            claimed = _claim_moderation_keys(
                _moderation_keys_for_query(query, [file_path])
            )
            if claimed is None:
                return
            await _clear_reply_markup(query)
            await stats.record_unscheduled()
            await _remove_post_and_show_next(query, context, resolved_idx, file_path)
            return

        if action == "push":
            try:
                idx = int(payload_parts[0])
            except (ValueError, IndexError):
                await message.reply_text("Invalid request")
                return
            selected = payload_parts[1] if len(payload_parts) > 1 else None
            scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
            scheduled_paths = [p[0] for p in scheduled_posts]
            file_path, resolved_idx = _resolve_indexed_target(
                scheduled_paths, idx, message
            )
            if file_path is None or resolved_idx is None:
                await _edit_message(query, "No posts scheduled.")
                return

            target_channels = bot_data.get("target_channel_ids")
            prompt = bot_data.get("prompt_target_channel")
            if prompt and selected and selected != "all":
                target_channels = [selected]
            if not target_channels:
                await message.reply_text("Target channel ID not set!")
                return

            claimed = _claim_moderation_keys(
                _moderation_keys_for_query(query, [file_path])
            )
            if claimed is None:
                return
            await _clear_reply_markup(query)

            scheduled_ts = await asyncio.to_thread(db.get_scheduled_time, file_path)
            meta = await storage.get_submission_metadata(file_path)
            caption = (
                CONFIG.branding.suggestion_caption
                if (meta and meta.get("user_id"))
                else None
            )
            temp_path = None
            try:
                temp_path, _ = await download_from_minio(file_path, BUCKET_MAIN)
                if temp_path is None:
                    raise MinioError(f"Failed to download {file_path} from MinIO")
                await send_media_to_telegram(
                    context.bot,
                    target_channels,
                    temp_path,
                    caption=caption,
                    supports_streaming=_is_streaming_video(temp_path),
                )
                file_name = os.path.basename(file_path)
                media_type = _media_type_from_path(temp_path or file_path)
                await stats.record_post_published(
                    len(target_channels),
                    scheduled_for=scheduled_ts,
                )
                await stats.record_approved(
                    media_type,
                    filename=file_name,
                    source=_opt_str(meta.get("source")) if meta else None,
                )
                await _notify_submitter(
                    context,
                    meta,
                    media_type,
                    "Отличные новости! Ваша {translated_media_type} публикация была одобрена и размещена в канале. Спасибо за ваш вклад!",
                    file_path,
                )
            finally:
                cleanup_temp_file(temp_path)
            await _remove_post_and_show_next(query, context, resolved_idx, file_path)
    except Exception as e:
        logger.error(f"Error in schedule_browser_callback: {e}")
        await message.reply_text("Failed to process request")
    finally:
        if claimed:
            _release_moderation_keys(claimed)


async def list_batch_files() -> list[str]:
    """Return the combined list of photo and video batch files."""
    photo_batch = await storage.list_files(BUCKET_MAIN, prefix=f"{PHOTOS_PATH}/batch_")
    video_batch = await storage.list_files(BUCKET_MAIN, prefix=f"{VIDEOS_PATH}/batch_")
    return photo_batch + video_batch


async def send_batch_preview(
    bot: Bot,
    chat_id: int,
    file_path: str,
    index: int,
    target_channels: list[str] | None = None,
    prompt_channel: bool = False,
) -> Message:
    """Show a preview of a batch file with navigation buttons."""
    buttons = [
        [
            InlineKeyboardButton("Prev", callback_data=f"/batch_prev:{index}"),
            InlineKeyboardButton("Remove", callback_data=f"/batch_remove:{index}"),
            InlineKeyboardButton("Next", callback_data=f"/batch_next:{index}"),
        ]
    ]
    channels = target_channels or []
    if prompt_channel and len(channels) > 1:
        for ch in channels:
            buttons.append(
                [
                    InlineKeyboardButton(
                        f"Push {ch}", callback_data=f"/batch_push:{index}:{ch}"
                    )
                ]
            )
        buttons.append(
            [InlineKeyboardButton("Push all", callback_data=f"/batch_push:{index}:all")]
        )
    else:
        buttons[0].insert(
            2, InlineKeyboardButton("Push", callback_data=f"/batch_push:{index}")
        )
    markup = InlineKeyboardMarkup(buttons)
    temp_path = None
    try:
        temp_path, _ = await download_from_minio(file_path, BUCKET_MAIN)
        if temp_path is None:
            raise MinioError(f"Failed to download {file_path} from MinIO")
        message = await send_media_to_telegram(
            bot,
            chat_id,
            temp_path,
            caption=file_path,
            supports_streaming=_is_streaming_video(temp_path),
        )
        if message is None:
            raise TelegramMediaError(f"Failed to send batch preview for {file_path}")
        await message.edit_reply_markup(reply_markup=markup)
        return message
    finally:
        cleanup_temp_file(temp_path)


async def batch_browser_callback(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Handle navigation and actions for batch posts."""
    set_locale(resolve_locale(update))
    query = update.callback_query
    message = _get_query_message(query)
    if query is None or message is None:
        return
    logger.info(
        f"Received batch browser callback from user {getattr(query.from_user, 'id', None)}"
    )
    if not await check_callback_admin_rights(update, context):
        return
    await query.answer()

    claimed: list[str] | None = None
    try:
        data = query.data or ""
        action_part, *payload_parts = data.split(":")
        action = action_part.split("_", 1)[1]
        bot_data = _get_bot_data(context)
        batch_files = await list_batch_files()
        if not batch_files:
            await _edit_message(query, "No items in batch.")
            return
        if action in {"prev", "next"}:
            try:
                idx = int(payload_parts[0])
            except (ValueError, IndexError):
                await message.reply_text("Invalid request")
                return
            if action == "prev":
                idx = (idx - 1) % len(batch_files)
            else:
                idx = (idx + 1) % len(batch_files)
            await message.delete()
            file_path = batch_files[idx]
            await send_batch_preview(
                context.bot,
                message.chat_id,
                file_path,
                idx,
                bot_data.get("target_channel_ids"),
                bool(bot_data.get("prompt_target_channel")),
            )
            return
        if action == "remove":
            try:
                idx = int(payload_parts[0])
            except (ValueError, IndexError):
                await message.reply_text("Invalid request")
                return
            file_path, resolved_idx = _resolve_indexed_target(batch_files, idx, message)
            if file_path is None or resolved_idx is None:
                await _edit_message(query, "No items in batch.")
                return

            claimed = _claim_moderation_keys(
                _moderation_keys_for_query(query, [file_path])
            )
            if claimed is None:
                return
            await _clear_reply_markup(query)

            await storage.delete_file(file_path, BUCKET_MAIN)
            await db.decrement_batch_count(1)
            batch_files = await list_batch_files()
            if not batch_files:
                await _edit_message(query, "No items in batch.")
                return
            await message.delete()
            next_idx = min(resolved_idx, len(batch_files) - 1)
            await send_batch_preview(
                context.bot,
                message.chat_id,
                batch_files[next_idx],
                next_idx,
                bot_data.get("target_channel_ids"),
                bool(bot_data.get("prompt_target_channel")),
            )
            return
        if action == "push":
            try:
                idx = int(payload_parts[0])
            except (ValueError, IndexError):
                await message.reply_text("Invalid request")
                return
            selected = payload_parts[1] if len(payload_parts) > 1 else None
            file_path, resolved_idx = _resolve_indexed_target(batch_files, idx, message)
            if file_path is None or resolved_idx is None:
                await _edit_message(query, "No items in batch.")
                return

            target_channels = bot_data.get("target_channel_ids")
            prompt = bot_data.get("prompt_target_channel")
            if prompt and selected and selected != "all":
                target_channels = [selected]
            if not target_channels:
                await message.reply_text("Target channel ID not set!")
                return

            claimed = _claim_moderation_keys(
                _moderation_keys_for_query(query, [file_path])
            )
            if claimed is None:
                return
            await _clear_reply_markup(query)

            meta = await storage.get_submission_metadata(file_path)
            caption = (
                CONFIG.branding.suggestion_caption
                if (meta and meta.get("user_id"))
                else None
            )
            temp_path = None
            try:
                temp_path, _ = await download_from_minio(file_path, BUCKET_MAIN)
                if temp_path is None:
                    raise MinioError(f"Failed to download {file_path} from MinIO")
                await send_media_to_telegram(
                    context.bot,
                    target_channels,
                    temp_path,
                    caption=caption,
                    supports_streaming=_is_streaming_video(temp_path),
                )
                file_name = os.path.basename(file_path)
                media_type = _media_type_from_path(temp_path or file_path)
                await stats.record_post_published(len(target_channels))
                await stats.record_approved(
                    media_type,
                    filename=file_name,
                    source=_opt_str(meta.get("source")) if meta else None,
                )
                await _notify_submitter(
                    context,
                    meta,
                    media_type,
                    "Отличные новости! Ваша {translated_media_type} публикация была одобрена и размещена в канале. Спасибо за ваш вклад!",
                    file_path,
                )
            finally:
                cleanup_temp_file(temp_path)
            await storage.delete_file(file_path, BUCKET_MAIN)
            await db.decrement_batch_count(1)
            batch_files = await list_batch_files()
            if not batch_files:
                await _edit_message(query, "No items in batch.")
                return
            await message.delete()
            next_idx = min(resolved_idx, len(batch_files) - 1)
            await send_batch_preview(
                context.bot,
                message.chat_id,
                batch_files[next_idx],
                next_idx,
                bot_data.get("target_channel_ids"),
                bool(bot_data.get("prompt_target_channel")),
            )
    except Exception as e:
        logger.error(f"Error in batch_browser_callback: {e}")
        await message.reply_text("Failed to process request")
    finally:
        if claimed:
            _release_moderation_keys(claimed)
