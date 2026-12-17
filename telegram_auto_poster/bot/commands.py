"""Bot command handlers for administrative and user interactions."""

import asyncio
import datetime
import os
import time
from typing import IO, Any, cast

from loguru import logger
from telegram import (
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    InputMediaDocument,
    InputMediaPhoto,
    InputMediaVideo,
    Update,
)
from telegram.ext import ContextTypes

import telegram_auto_poster.utils.db as db
from telegram_auto_poster.bot.callbacks import (
    _add_media_hash,
    _media_type_from_path,
    build_status_panel,
    list_batch_files,
    send_batch_preview,
    send_schedule_preview,
)
from telegram_auto_poster.bot.handlers import notify_user
from telegram_auto_poster.bot.permissions import check_admin_rights
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    CONFIG,
    DOWNLOADS_PATH,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    VIDEOS_PATH,
    apply_config_to_bot_data,
    reload_config_if_changed,
)
from telegram_auto_poster.utils.db import _redis_key, get_async_redis_client
from telegram_auto_poster.utils.general import (
    MinioError,
    TelegramMediaError,
    cleanup_temp_file,
    download_from_minio,
    extract_paths_from_message,
    extract_telegram_file_id,
    fetch_submission_metadata_bulk,
    send_media_to_telegram,
)
from telegram_auto_poster.utils.i18n import _, resolve_locale, set_locale
from telegram_auto_poster.utils.scheduler import (
    get_due_posts,
    is_schedule_paused,
    set_schedule_pause,
)
from telegram_auto_poster.utils.stats import stats
from telegram_auto_poster.utils.storage import storage
from telegram_auto_poster.utils.timezone import (
    UTC,
    format_display,
    now_utc,
    parse_human_schedule_time,
    parse_relative_duration_seconds,
)
from telegram_auto_poster.utils.trash import (
    move_to_trash,
    purge_expired_trash,
    restore_from_trash,
)
from telegram_auto_poster.utils.ui import (
    CALLBACK_CONFIRM_DELETE_BATCH,
    CALLBACK_CONFIRM_RESET_STATS,
    CALLBACK_STATUS_ACTION,
    confirm_action_keyboard,
)

_VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
_PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
_MAINTENANCE_INTERVAL_SECONDS = 30 * 60
_LOW_QUEUE_ALERT_COOLDOWN_SECONDS = 6 * 60 * 60
_BATCH_DOWNLOAD_CONCURRENCY = 6
_LAST_MAINTENANCE_RUN_MONO: float | None = None


def _get_message(update: Update) -> Any:
    """Return the message or effective_message for an update, or None if unavailable."""
    return getattr(update, "message", None) or getattr(
        update, "effective_message", None
    )


def _get_user_id(update: Update) -> int | None:
    """Return the effective user ID, or None if unavailable."""
    user = getattr(update, "effective_user", None)
    return getattr(user, "id", None) if user is not None else None


def _is_document_batch_path(file_path: str) -> bool:
    """Return True when ``file_path`` cannot be grouped with photos/videos."""
    ext = os.path.splitext(file_path)[1].lower()
    return ext not in _PHOTO_EXTENSIONS and ext not in _VIDEO_EXTENSIONS


def _cleanup_prepared_batch_items(items: list[dict[str, object]]) -> None:
    """Close file handles and delete temp files for prepared batch items."""
    for item in items:
        file_obj = cast(IO[bytes] | None, item.get("file_obj"))
        if file_obj is not None:
            try:
                file_obj.close()
            except Exception:
                pass
        cleanup_temp_file(cast(str | None, item.get("temp_path")))


async def _prepare_batch_media_items(
    batch_files: list[str],
) -> list[dict[str, object]]:
    """Load a chunk of batch media concurrently, cleaning up handles and temp files on failure."""
    if not batch_files:
        return []

    base_names = [os.path.basename(file_path) for file_path in batch_files]
    metadata_list = await fetch_submission_metadata_bulk(storage, base_names)
    sem = asyncio.Semaphore(_BATCH_DOWNLOAD_CONCURRENCY)
    created_items: list[dict[str, object]] = []

    async def _prepare_one(
        file_path: str,
        base_name: str,
        user_metadata: dict[str, Any] | None,
    ) -> dict[str, object]:
        async with sem:
            temp_path, _mime = await download_from_minio(file_path, BUCKET_MAIN)
            if temp_path is None:
                raise MinioError(f"Failed to download {file_path} from MinIO")
            ext = os.path.splitext(temp_path)[1].lower()
            try:
                file_obj: IO[bytes] = open(temp_path, "rb")
            except Exception:
                cleanup_temp_file(temp_path)
                raise

            is_video = ext in _VIDEO_EXTENSIONS
            is_photo = ext in _PHOTO_EXTENSIONS
            info: dict[str, object] = {
                "file_path": file_path,
                "temp_path": temp_path,
                "file_obj": file_obj,
                "media_type": "video" if is_video else "photo",
                "is_document": not (is_video or is_photo),
                "base_name": base_name,
                "user_metadata": user_metadata,
            }
            if is_video:
                info["input_media"] = InputMediaVideo(file_obj, supports_streaming=True)
            elif is_photo:
                info["input_media"] = InputMediaPhoto(file_obj)
            else:
                info["input_media"] = InputMediaDocument(file_obj)
            created_items.append(info)
            return info

    try:
        results = await asyncio.gather(
            *(
                _prepare_one(file_path, base_name, user_metadata)
                for file_path, base_name, user_metadata in zip(
                    batch_files, base_names, metadata_list
                )
            ),
            return_exceptions=True,
        )
        first_error: BaseException | None = None
        media_items: list[dict[str, object]] = []
        for result in results:
            if isinstance(result, BaseException):
                if first_error is None:
                    first_error = result
                continue
            media_items.append(result)
        if first_error is not None:
            raise first_error
    except BaseException:
        _cleanup_prepared_batch_items(created_items)
        raise

    return media_items


def _partition_batch_chunks(
    batch_files: list[str], chunk_size: int = 10
) -> list[list[str]]:
    """Split batch files into homogeneous chunks of at most ``chunk_size`` items.

    Telegram ``sendMediaGroup`` forbids mixing ``InputMediaDocument`` with
    photos/videos, so document items are kept in separate chunks.
    """
    media_files: list[str] = []
    document_files: list[str] = []
    for file_path in batch_files:
        if _is_document_batch_path(file_path):
            document_files.append(file_path)
        else:
            media_files.append(file_path)

    chunks: list[list[str]] = []
    for bucket_files in (media_files, document_files):
        for start in range(0, len(bucket_files), chunk_size):
            chunks.append(bucket_files[start : start + chunk_size])
    return chunks


async def start_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Start the bot and provide a welcome message."""
    message = _get_message(update)
    if message is None:
        return
    logger.info(f"Received /start command from user {_get_user_id(update)}")
    set_locale(resolve_locale(update))
    await message.reply_text(_("Привет! Присылай сюда свои мемы)"))


async def help_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Display help information about the bot."""
    message = _get_message(update)
    if message is None:
        return
    user_id = _get_user_id(update)
    logger.info(f"Received /help command from user {user_id}")
    set_locale(resolve_locale(update))

    is_admin = False
    if (
        user_id is not None
        and hasattr(context, "bot_data")
        and "admin_ids" in context.bot_data
    ):
        admin_ids = context.bot_data["admin_ids"]
        if user_id in admin_ids:
            is_admin = True
    channel_label = CONFIG.branding.attribution or "@ooodnakov_memes"
    help_text_parts = [
        _(
            "<b>Предложка для {channel}</b>\n\n"
            "<b>Команды пользователя:</b>\n"
            "• /start — Запустить бота\n"
            "• /help — Показать справку\n\n"
            "<b>Как предложить мем:</b>\n"
            "1. Отправьте фото или видео этому боту (как медиа, не файлом)\n"
            "2. Администраторы проверят вашу предложку\n"
            "3. Вы получите уведомление о результате"
        ).format(channel=channel_label)
    ]

    if is_admin:
        help_text_parts.append(
            _(
                "<b>Команды администратора:</b>\n"
                "• /status — Панель управления (очередь, пакет, пауза)\n"
                "• /sch — Просмотр и управление очередью\n"
                "• /batch — Просмотр текущего пакета\n"
                "• /sendall — Опубликовать весь пакет в канал\n"
                "• /pause [время] — Пауза автопостинга (напр. /pause 2h)\n"
                "• /resume — Возобновить автопостинг\n"
                "• /schedule <время> — Запланировать/перенести (ответом: 18:30, +2h, завтра 10:00, YYYY-MM-DD HH:MM)\n"
                "• /stats — Статистика обработки медиа\n"
                "• /delete_batch — Очистить пакет (с подтверждением)\n"
                "• /reset_stats — Сбросить дневную статистику (с подтверждением)\n"
                "• /save_stats — Принудительно сохранить статистику\n"
                "• /ok / /notok / /untrash — Быстрая модерация ответом на пост\n"
                "• /get — Показать ID текущего чата\n\n"
                "<b>Кнопки на карточке модерации:</b>\n"
                "• 📦 В пакет — Добавить медиа в пакет\n"
                "• ⏰ В очередь — Поставить в ближайший свободный слот\n"
                "• 🚀 Опубликовать — Опубликовать сразу в канал\n"
                "• 🗑 В корзину — Отклонить и перенести в корзину\n"
                "• ✍️ Подпись — Вкл/выкл подпись предложки"
            )
        )

    help_text = "\n\n".join(help_text_parts)

    logger.info(help_text)
    await message.reply_text(help_text, parse_mode="HTML")


async def get_chat_id_command(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Get the current chat ID."""
    message = _get_message(update)
    chat = getattr(update, "effective_chat", None)
    if message is None or chat is None:
        return
    set_locale(resolve_locale(update))
    chat_id = chat.id
    logger.info(f"Received /get chat_id command, returning ID: {chat_id}")
    await message.reply_text(_("This chat ID is: {chat_id}").format(chat_id=chat_id))


async def stats_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Show bot statistics."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /stats command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    try:
        report = await stats.generate_stats_report()
        if not report or not report.strip():
            report = _("No statistics available.")
        await message.reply_text(report, parse_mode="HTML")
    except Exception as e:
        logger.error(f"Error generating stats report: {e}")
        await message.reply_text(
            _("Sorry, there was an error generating the statistics report.")
        )


async def status_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Display an interactive admin status and quick-actions panel."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /status command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    try:
        text, keyboard = await build_status_panel()
        await message.reply_text(text, parse_mode="HTML", reply_markup=keyboard)
    except Exception as e:
        logger.error(f"Error in status_command: {e}")
        await message.reply_text(
            _("Sorry, there was an error retrieving the bot status.")
        )


async def pause_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Pause scheduled autoposting indefinitely or for a relative duration."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /pause command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    args = getattr(context, "args", None) or []
    until_ts: int | None = None
    if args:
        raw = " ".join(args)
        try:
            seconds = parse_relative_duration_seconds(raw)
            until_ts = int(
                (now_utc() + datetime.timedelta(seconds=seconds)).timestamp()
            )
        except ValueError:
            try:
                until_ts = parse_human_schedule_time(raw)
            except ValueError:
                await message.reply_text(
                    _(
                        "Invalid pause duration. Examples: /pause, /pause 2h, /pause 30m, /pause 18:30"
                    )
                )
                return

    state = await asyncio.to_thread(set_schedule_pause, paused=True, until_ts=until_ts)
    if state.get("paused_until"):
        until_display = format_display(
            datetime.datetime.fromtimestamp(int(state["paused_until"]), tz=UTC)
        )
        text = _("⏸ Autoposting paused until {time}.").format(time=until_display)
    else:
        text = _("⏸ Autoposting paused until resumed.")
    await message.reply_text(
        text,
        reply_markup=InlineKeyboardMarkup(
            [
                [
                    InlineKeyboardButton(
                        _("▶️ Resume"),
                        callback_data=f"{CALLBACK_STATUS_ACTION}:resume",
                    )
                ]
            ]
        ),
    )


async def resume_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Resume scheduled autoposting."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /resume command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    await asyncio.to_thread(set_schedule_pause, paused=False, until_ts=None)
    await message.reply_text(_("▶️ Autoposting resumed."))


async def reset_stats_command(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Reset daily statistics (with inline confirmation unless ``confirm`` is passed)."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /reset_stats command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    args = getattr(context, "args", None) or []
    confirmed = any(
        str(arg).strip().lower() in {"confirm", "yes", "--force"} for arg in args
    )
    if not confirmed:
        await message.reply_text(
            _("Reset daily statistics? This cannot be undone."),
            reply_markup=confirm_action_keyboard(
                f"{CALLBACK_CONFIRM_RESET_STATS}:yes",
                f"{CALLBACK_CONFIRM_RESET_STATS}:no",
                _("✅ Reset stats"),
            ),
        )
        return

    try:
        result = await stats.reset_daily_stats()
        if not result or not result.strip():
            result = _("Daily statistics have been reset.")
        await message.reply_text(result)
    except Exception as e:
        logger.error(f"Error resetting stats: {e}")
        await message.reply_text(
            _("Sorry, there was an error resetting the statistics.")
        )


async def save_stats_command(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Persist collected statistics to storage."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /save_stats command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    try:
        await stats.force_save()
        await message.reply_text(_("Stats saved!"))
    except Exception as e:
        logger.error(f"Error saving stats: {e}")
        await message.reply_text(_("Sorry, there was an error saving the statistics."))


async def daily_stats_callback(context: ContextTypes.DEFAULT_TYPE) -> None:
    """Send daily statistics report to the admin chat at midnight."""
    try:
        report = await stats.generate_stats_report(reset_daily=False)
        job = getattr(context, "job", None)
        chat_id = (
            job.chat_id
            if job is not None and job.chat_id
            else context.application.bot_data.get("chat_id")
        )
        if not chat_id:
            logger.error("No chat_id configured for daily stats report")
            return
        await context.bot.send_message(chat_id=chat_id, text=report, parse_mode="HTML")
        await stats.reset_daily_stats()
    except Exception as e:
        logger.error(f"Error sending daily stats report: {e}")


async def ok_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Approve and immediately publish media linked to the replied review message."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /ok command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    target_message = getattr(message, "reply_to_message", None) or message
    paths = extract_paths_from_message(target_message)
    if not paths:
        await message.reply_text(
            _("No media paths found. Reply to a review message or include paths.")
        )
        return

    target_channels = context.bot_data.get("target_channel_ids")
    if not target_channels:
        await message.reply_text("Target channel ID not set!")
        return

    prompt = context.bot_data.get("prompt_target_channel")
    if prompt and len(target_channels) > 1:
        args = getattr(context, "args", None) or []
        if not args:
            await message.reply_text(
                "Specify channels or 'all': " + " ".join(map(str, target_channels))
            )
            return
        if any(a.lower() == "all" for a in args):
            selected_channels = target_channels
        else:
            selected_channels = [c for c in args if c in target_channels]
        if not selected_channels:
            await message.reply_text("No valid channels specified.")
            return
        target_channels = selected_channels

    try:
        published_count = 0
        for path in paths:
            file_name = os.path.basename(path)
            file_prefix = f"{path.rsplit('/', 1)[0]}/" if "/" in path else ""
            meta = await storage.get_submission_metadata(path)
            temp_path: str | None = None
            try:
                temp_path, _mime = await download_from_minio(path, BUCKET_MAIN)
                if temp_path is None:
                    raise MinioError(f"Failed to download {path} from MinIO")
                ext = os.path.splitext(temp_path)[1].lower()
                media_type = "photo" if ext in _PHOTO_EXTENSIONS else "video"

                await send_media_to_telegram(
                    context.bot,
                    target_channels,
                    temp_path,
                    caption=None,
                    supports_streaming=(media_type == "video"),
                )

                await _add_media_hash(
                    file_name,
                    media_type,
                    file_prefix,
                    temp_path,
                    meta,
                    "ok_command",
                )

                meta_user_id = meta.get("user_id") if meta else None
                meta_message_id = meta.get("message_id") if meta else None
                meta_source = meta.get("source") if meta else None
                if (
                    meta
                    and isinstance(meta_user_id, int)
                    and meta_user_id
                    and not meta.get("notified")
                ):
                    translated = "фото" if media_type == "photo" else "видео"
                    try:
                        await notify_user(
                            context,
                            meta_user_id,
                            "Отличные новости! Ваша {translated_media_type} публикация была одобрена и размещена в канале. Спасибо за ваш вклад!".format(
                                translated_media_type=translated
                            ),
                            reply_to_message_id=meta_message_id
                            if isinstance(meta_message_id, int)
                            else None,
                        )
                        await storage.mark_notified(path)
                    except Exception as exc:
                        logger.error(f"Failed to notify user in ok_command: {exc}")

                await storage.delete_file(path, BUCKET_MAIN)
                logger.info(f"Created new post from /ok: {path}")

                await stats.record_post_published(len(target_channels))
                await stats.record_approved(
                    media_type,
                    filename=file_name,
                    source=meta_source if isinstance(meta_source, str) else None,
                )
                published_count += 1
            finally:
                cleanup_temp_file(temp_path)

        if published_count:
            await message.reply_text("Post approved!")

    except MinioError as e:
        logger.error(f"MinIO error in ok_command: {e}")
        await message.reply_text(f"Error: {str(e)}")
    except TelegramMediaError as e:
        logger.error(f"Telegram error in ok_command: {e}")
        await message.reply_text(f"Error: {str(e)}")
    except Exception as e:
        logger.error(f"Unexpected error in ok_command: {e}")
        await message.reply_text(f"An unexpected error occurred: {str(e)}")


async def notok_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Move media linked to the message into the trash."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /notok command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    await purge_expired_trash()

    target_message = getattr(message, "reply_to_message", None) or message
    paths = extract_paths_from_message(target_message)
    if not paths:
        await message.reply_text(
            _("No media paths found. Reply to a review message or include paths."),
        )
        return

    results: list[tuple[str, datetime.datetime]] = []
    for path in paths:
        meta = await storage.get_submission_metadata(path)
        try:
            trash_path, _trashed_at, expires_at = await move_to_trash(path)
        except Exception as exc:
            logger.error(f"Failed to move {path} to trash via command: {exc}")
            await message.reply_text(
                _("Failed to move {path} to trash: {error}").format(
                    path=path, error=str(exc)
                )
            )
            continue

        file_name = os.path.basename(path)
        media_type = _media_type_from_path(path)
        meta_user_id = meta.get("user_id") if meta else None
        meta_message_id = meta.get("message_id") if meta else None
        meta_source = meta.get("source") if meta else None
        await stats.record_rejected(
            media_type,
            filename=file_name,
            source=meta_source if isinstance(meta_source, str) else None,
        )

        if (
            meta
            and isinstance(meta_user_id, int)
            and meta_user_id
            and not meta.get("notified")
        ):
            translated = "фото" if media_type == "photo" else "видео"
            try:
                await notify_user(
                    context,
                    meta_user_id,
                    "Ваша {translated_media_type} публикация была рассмотрена, но не была опубликована. Вы можете попробовать еще раз в будущем!".format(
                        translated_media_type=translated
                    ),
                    reply_to_message_id=meta_message_id
                    if isinstance(meta_message_id, int)
                    else None,
                )
                await storage.mark_notified(path)
            except Exception as exc:
                logger.error(f"Failed to notify user about rejection: {exc}")

        results.append((trash_path, expires_at))

    if results:
        display = format_display(results[-1][1])
        lines = [
            _("Moved to trash until {time}").format(time=display),
            *[path for path, _ in results],
        ]
        await message.reply_text("\n".join(lines))


async def untrash_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Restore trashed media referenced by the message."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /untrash command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    await purge_expired_trash()

    target_message = getattr(message, "reply_to_message", None) or message
    paths = extract_paths_from_message(target_message)
    if not paths:
        await message.reply_text(
            _(
                "No trashed media paths found. Reply to a trash message or include paths."
            ),
        )
        return

    restored: list[str] = []
    for path in paths:
        try:
            restored.append(await restore_from_trash(path))
        except Exception as exc:
            logger.error(f"Failed to restore {path} from trash via command: {exc}")
            await message.reply_text(
                _("Failed to restore {path}: {error}").format(path=path, error=str(exc))
            )

    if restored:
        lines = [_("Restored for review:"), *restored]
        await message.reply_text("\n".join(lines))


async def delete_batch_command(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Delete the current batch of media."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /delete_batch command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    try:
        photo_batch = await storage.list_files(
            BUCKET_MAIN, prefix=f"{PHOTOS_PATH}/batch_"
        )
        video_batch = await storage.list_files(
            BUCKET_MAIN, prefix=f"{VIDEOS_PATH}/batch_"
        )
        batch_files = photo_batch + video_batch

        if not batch_files:
            await message.reply_text(_("No files in batch to delete!"))
            return

        args = getattr(context, "args", None) or []
        confirmed = any(
            str(arg).strip().lower() in {"confirm", "yes", "--force"} for arg in args
        )
        if not confirmed:
            await message.reply_text(
                _("Delete all {count} file(s) from the batch?").format(
                    count=len(batch_files)
                ),
                reply_markup=confirm_action_keyboard(
                    f"{CALLBACK_CONFIRM_DELETE_BATCH}:yes",
                    f"{CALLBACK_CONFIRM_DELETE_BATCH}:no",
                    _("✅ Delete ({count})").format(count=len(batch_files)),
                ),
            )
            return

        deleted_count = 0
        for object_name in batch_files:
            try:
                await storage.delete_file(object_name, BUCKET_MAIN)
                deleted_count += 1
            except Exception as e:
                logger.error(f"Error deleting {object_name}: {e}")
                await stats.record_error(
                    "storage", f"Failed to delete batch file: {str(e)}"
                )

        await db.decrement_batch_count(deleted_count)
        await message.reply_text(f"Batch deleted! ({deleted_count} files removed)")
    except Exception as e:
        logger.error(f"Error in delete_batch_command: {e}")
        await message.reply_text(f"Error: {str(e)}")


async def send_luba_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Send all downloaded files to the Luba chat."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /luba command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    luba_chat = context.bot_data.get("luba_chat")
    if not luba_chat:
        await message.reply_text("Luba chat is not configured.")
        return

    try:
        download_files = await storage.list_files(BUCKET_MAIN, prefix=DOWNLOADS_PATH)

        if not download_files:
            await message.reply_text("No files to send to Luba.")
            return

        sent_count = 0
        error_count = 0

        for object_name in download_files:
            temp_path = None
            try:
                temp_path, _mime = await download_from_minio(object_name, BUCKET_MAIN)
                if not temp_path:
                    error_count += 1
                    continue

                ext = os.path.splitext(temp_path)[1].lower()
                media_type = "video" if ext in _VIDEO_EXTENSIONS else "photo"

                await send_media_to_telegram(
                    context.bot,
                    luba_chat,
                    temp_path,
                    caption=None,
                    supports_streaming=(media_type == "video"),
                )
                sent_count += 1
                await asyncio.sleep(1)  # Rate limiting
            except (MinioError, TelegramMediaError) as e:
                logger.error(f"Error sending {object_name} to Luba: {e}")
                error_count += 1
            finally:
                cleanup_temp_file(temp_path)

        status_message = f"Sent {sent_count} files to Luba."
        if error_count > 0:
            status_message += f" {error_count} files could not be sent."

        await message.reply_text(status_message)
    except Exception as e:
        logger.error(f"Error in send_luba_command: {e}")
        await message.reply_text(f"Error: {str(e)}")


def _is_pending_media_path(path: str) -> bool:
    """Return whether ``path`` is a pending (non-batch) photo or video."""
    if path.startswith((f"{PHOTOS_PATH}/batch_", f"{VIDEOS_PATH}/batch_")):
        return False
    ext = os.path.splitext(path)[1].lower()
    if path.startswith(f"{PHOTOS_PATH}/"):
        return ext in _PHOTO_EXTENSIONS
    if path.startswith(f"{VIDEOS_PATH}/"):
        return ext in _VIDEO_EXTENSIONS
    return False


def _parse_iso_utc(raw_value: object) -> datetime.datetime | None:
    """Parse an ISO datetime string and normalize it to UTC."""
    if not isinstance(raw_value, str) or not raw_value:
        return None
    try:
        parsed = datetime.datetime.fromisoformat(raw_value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


async def _resolve_pending_created_at(path: str) -> datetime.datetime | None:
    """Resolve creation timestamp from metadata first, falling back to MinIO stat."""
    meta = await storage.get_submission_metadata(path)
    if meta:
        parsed = _parse_iso_utc(meta.get("timestamp"))
        if parsed is not None:
            return parsed

    try:
        stat = await storage.client.stat_object(
            bucket_name=BUCKET_MAIN, object_name=path
        )
        last_modified = getattr(stat, "last_modified", None)
        if isinstance(last_modified, datetime.datetime):
            if last_modified.tzinfo is None:
                return last_modified.replace(tzinfo=UTC)
            return last_modified.astimezone(UTC)
    except Exception:
        return None
    return None


async def _claim_cooldown_slot(key_scope: str, key_name: str, ttl_seconds: int) -> bool:
    """Claim a Valkey-backed cooldown key using ``SET NX EX``."""
    try:
        client = get_async_redis_client()
        key = _redis_key(key_scope, key_name)
        return bool(await client.set(key, "1", nx=True, ex=ttl_seconds))
    except Exception as exc:
        logger.debug(f"Cooldown key {key_scope}:{key_name} check failed: {exc}")
        return False


async def _maybe_run_periodic_maintenance() -> bool:
    """Run trash expiry and stale-backlog cleanup at most once every 30 minutes."""
    global _LAST_MAINTENANCE_RUN_MONO
    now_mono = time.monotonic()
    if (
        _LAST_MAINTENANCE_RUN_MONO is not None
        and (now_mono - _LAST_MAINTENANCE_RUN_MONO) < _MAINTENANCE_INTERVAL_SECONDS
    ):
        return False

    claimed = await _claim_cooldown_slot(
        "maintenance", "last_run", _MAINTENANCE_INTERVAL_SECONDS
    )
    if not claimed:
        _LAST_MAINTENANCE_RUN_MONO = now_mono
        return False

    _LAST_MAINTENANCE_RUN_MONO = now_mono
    try:
        await purge_expired_trash()
    except Exception as exc:
        logger.warning(f"Periodic expired trash purge failed: {exc}")

    auto_trash_days = int(CONFIG.backlog.auto_trash_days)
    if auto_trash_days > 0:
        try:
            cutoff = now_utc() - datetime.timedelta(days=auto_trash_days)
            objects = await storage.list_files(BUCKET_MAIN)
            for path in objects:
                if not _is_pending_media_path(path):
                    continue
                created_at = await _resolve_pending_created_at(path)
                if created_at is not None and created_at <= cutoff:
                    await move_to_trash(path)
        except Exception as exc:
            logger.warning(f"Periodic stale pending media cleanup failed: {exc}")
    return True


async def _maybe_send_low_queue_alert(context: ContextTypes.DEFAULT_TYPE) -> bool:
    """Notify admin chat once per 6h when remaining scheduled queue drops below threshold."""
    schedule_cfg = CONFIG.schedule
    if (
        not schedule_cfg.low_queue_alert_enabled
        or schedule_cfg.low_queue_threshold <= 0
    ):
        return False

    remaining = await asyncio.to_thread(db.get_scheduled_posts_count)
    if remaining >= schedule_cfg.low_queue_threshold:
        return False

    bot_data = getattr(context, "bot_data", None)
    chat_id = bot_data.get("chat_id") if isinstance(bot_data, dict) else None
    bot = getattr(context, "bot", None)
    if not chat_id or bot is None or not hasattr(bot, "send_message"):
        return False

    claimed = await _claim_cooldown_slot(
        "schedule", "low_queue_alert_sent", _LOW_QUEUE_ALERT_COOLDOWN_SECONDS
    )
    if not claimed:
        return False

    try:
        await bot.send_message(
            chat_id=chat_id,
            text=(
                f"⚠️ Low scheduled queue: {remaining} post(s) remaining "
                f"(threshold: {schedule_cfg.low_queue_threshold})."
            ),
        )
        return True
    except Exception as exc:
        logger.warning(f"Failed to send low-queue alert: {exc}")
        return False


async def post_scheduled_media_job(context: ContextTypes.DEFAULT_TYPE) -> None:
    """Job to post scheduled media."""
    logger.info("Running scheduled media job...")
    try:
        try:
            changed, cfg = reload_config_if_changed()
            if changed and isinstance(context.bot_data, dict):
                apply_config_to_bot_data(context.bot_data, cfg)
        except Exception as exc:
            logger.warning(f"Failed to reload runtime config in scheduled job: {exc}")

        await _maybe_run_periodic_maintenance()

        if await asyncio.to_thread(is_schedule_paused):
            logger.info("Scheduled posting is paused; skipping due posts.")
            return

        scheduled_posts = await asyncio.to_thread(get_due_posts)

        if not scheduled_posts:
            logger.info("No scheduled posts to publish.")
            return

        target_channels = context.bot_data.get("target_channel_ids")
        if not target_channels:
            logger.error("Target channel ID not set! Cannot post scheduled media.")
            return

        published_count = 0
        scheduled_metas = await fetch_submission_metadata_bulk(
            storage, [post[0] for post in scheduled_posts]
        )
        for post, meta in zip(scheduled_posts, scheduled_metas):
            file_path, timestamp = post
            logger.info(
                f"Processing scheduled post: {file_path} scheduled for "
                f"{format_display(datetime.datetime.fromtimestamp(timestamp, tz=UTC))}"
            )

            temp_path = None
            try:
                caption = (
                    CONFIG.branding.suggestion_caption
                    if (meta and meta.get("user_id"))
                    else None
                )
                temp_path, _mime = await download_from_minio(file_path, BUCKET_MAIN)
                if temp_path is None:
                    raise MinioError(f"Failed to download {file_path} from MinIO")
                ext = os.path.splitext(temp_path)[1].lower()
                is_video = ext in _VIDEO_EXTENSIONS
                if is_video:
                    media_kind = "video"
                elif ext == ".gif":
                    media_kind = "animation"
                elif ext in _PHOTO_EXTENSIONS:
                    media_kind = "photo"
                else:
                    media_kind = "document"

                reused_file_id: str | None = None
                delivered_channels = 0
                for channel in target_channels:
                    try:
                        send_kwargs: dict[str, Any] = {
                            "caption": caption,
                            "supports_streaming": is_video,
                        }
                        if reused_file_id is not None:
                            send_kwargs["file_id"] = reused_file_id
                        sent_msg = await send_media_to_telegram(
                            context.bot,
                            [channel],
                            temp_path,
                            **send_kwargs,
                        )
                        if reused_file_id is None:
                            reused_file_id = extract_telegram_file_id(
                                sent_msg, media_kind
                            )
                        delivered_channels += 1
                    except Exception as send_exc:
                        logger.error(
                            f"Error sending scheduled post {file_path} to {channel}: {send_exc}"
                        )
                        await stats.record_error(
                            "telegram",
                            f"Failed to send scheduled post {file_path} to {channel}: {send_exc}",
                        )

                if delivered_channels == 0:
                    continue

                # Remove from schedule immediately after delivery to prevent infinite reposting
                await asyncio.to_thread(db.remove_scheduled_post, file_path)

                file_name = os.path.basename(file_path)
                media_type = "video" if is_video else "photo"

                meta_user_id = meta.get("user_id") if meta else None
                meta_message_id = meta.get("message_id") if meta else None
                meta_source = meta.get("source") if meta else None
                if (
                    meta
                    and isinstance(meta_user_id, int)
                    and meta_user_id
                    and not meta.get("notified")
                ):
                    translated = "фото" if media_type == "photo" else "видео"
                    try:
                        await notify_user(
                            context,
                            meta_user_id,
                            "Отличные новости! Ваша {translated_media_type} публикация была одобрена и размещена в канале. Спасибо за ваш вклад!".format(
                                translated_media_type=translated
                            ),
                            reply_to_message_id=meta_message_id
                            if isinstance(meta_message_id, int)
                            else None,
                        )
                        await storage.mark_notified(file_path)
                    except Exception as notify_exc:
                        logger.error(
                            f"Failed to notify user for scheduled post {file_path}: {notify_exc}"
                        )

                try:
                    await stats.record_post_published(
                        delivered_channels,
                        scheduled_for=timestamp,
                    )
                    await stats.record_approved(
                        media_type,
                        filename=file_name,
                        source=meta_source if isinstance(meta_source, str) else None,
                    )
                except Exception as stats_exc:
                    logger.error(
                        f"Failed to record stats for scheduled post {file_path}: {stats_exc}"
                    )

                try:
                    await storage.delete_file(file_path, BUCKET_MAIN)
                except Exception as del_exc:
                    logger.error(
                        f"Failed to delete scheduled file {file_path}: {del_exc}"
                    )

                published_count += 1
                logger.info(f"Successfully posted scheduled media: {file_path}")
            except Exception as e:
                logger.error(f"Error processing scheduled post {file_path}: {e}")
            finally:
                cleanup_temp_file(temp_path)

        if published_count > 0:
            await _maybe_send_low_queue_alert(context)

    except Exception as e:
        logger.error(f"Error in post_scheduled_media_job: {e}")


async def schedule_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Schedule or reschedule a post at an explicit time."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /schedule command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    reply_to = getattr(message, "reply_to_message", None)
    if not reply_to:
        await message.reply_text("Reply to a post to schedule it")
        return

    args = getattr(context, "args", None)
    if not args:
        await message.reply_text(
            _(
                "Usage: /schedule <time>\n"
                "Examples: /schedule 18:30, /schedule +2h, /schedule tomorrow 10:00, /schedule YYYY-MM-DD HH:MM"
            )
        )
        return

    dt_str = " ".join(args)
    try:
        utc_ts = parse_human_schedule_time(dt_str)
    except ValueError:
        await message.reply_text(
            _(
                "Invalid datetime format. Try: 18:30, +2h, tomorrow 10:00, or YYYY-MM-DD HH:MM"
            )
        )
        return

    paths = extract_paths_from_message(reply_to)
    if not paths:
        await message.reply_text("Cannot determine file path")
        return

    try:
        for path in paths:
            was_scheduled = path.startswith(f"{SCHEDULED_PATH}/")
            file_name = os.path.basename(path)
            media_type = _media_type_from_path(path)
            file_prefix = f"{path.rsplit('/', 1)[0]}/" if "/" in path else ""

            await _add_media_hash(
                file_name,
                media_type,
                file_prefix,
                None,
                None,
                "schedule_command",
            )

            target_path = path
            if not was_scheduled:
                new_path = f"{SCHEDULED_PATH}/{file_name}"
                moved = await storage.move_file(path, new_path, bucket_name=BUCKET_MAIN)
                if not moved:
                    raise MinioError(f"Failed to move {path} to {new_path}")
                target_path = new_path

            await asyncio.to_thread(db.add_scheduled_post, utc_ts, target_path)
            await stats.record_scheduled(utc_ts, is_reschedule=was_scheduled)

        await message.reply_text(
            f"Scheduled for {format_display(datetime.datetime.fromtimestamp(utc_ts, tz=UTC))}"
        )
    except Exception as e:
        logger.error(f"Error in schedule_command: {e}")
        await stats.record_error("processing", f"Error in schedule_command: {str(e)}")
        await message.reply_text(f"Error scheduling post: {str(e)}")


async def sch_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Show scheduled posts."""
    message = _get_message(update)
    chat = getattr(update, "effective_chat", None)
    if message is None or chat is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /sch command from user {_get_user_id(update)}")

    if not await check_admin_rights(update, context):
        return

    try:
        scheduled_posts = await asyncio.to_thread(db.get_scheduled_posts)
        if not scheduled_posts:
            await message.reply_text("No posts scheduled.")
            return

        first_path, first_ts = scheduled_posts[0]
        await send_schedule_preview(
            context.bot,
            chat.id,
            first_path,
            0,
            context.bot_data.get("target_channel_ids"),
            bool(context.bot_data.get("prompt_target_channel")),
            total=len(scheduled_posts),
            scheduled_ts=first_ts,
        )
    except Exception as e:
        logger.error(f"Error in sch_command: {e}")
        await message.reply_text("Sorry, there was an error retrieving the schedule.")


async def batch_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Show pending batch posts."""
    message = _get_message(update)
    chat = getattr(update, "effective_chat", None)
    if message is None or chat is None:
        return
    set_locale(resolve_locale(update))
    logger.info(f"Received /batch command from user {_get_user_id(update)}")
    if not await check_admin_rights(update, context):
        return
    try:
        batch_files = await list_batch_files()
        if not batch_files:
            await message.reply_text("No items in batch.")
            return
        first_path = batch_files[0]
        await send_batch_preview(
            context.bot,
            chat.id,
            first_path,
            0,
            context.bot_data.get("target_channel_ids"),
            bool(context.bot_data.get("prompt_target_channel")),
            total=len(batch_files),
        )
    except Exception as e:
        logger.error(f"Error in batch_command: {e}")
        await message.reply_text("Sorry, there was an error retrieving the batch.")


async def send_batch_to_channels(
    context: ContextTypes.DEFAULT_TYPE,
    target_channels: list[Any],
    batch_files: list[str] | None = None,
) -> int:
    """Send every batch item to ``target_channels`` and return the sent count."""
    files = await list_batch_files() if batch_files is None else batch_files
    if not files:
        return 0

    notified_users: set[int] = set()
    sent_count = 0

    for chunk_files in _partition_batch_chunks(files, chunk_size=10):
        group = await _prepare_batch_media_items(chunk_files)
        delivered_channels = 0
        try:
            if len(group) == 1:
                single = group[0]
                temp_path = cast(str, single["temp_path"])
                is_video = single["media_type"] == "video"
                media_kind = (
                    "video"
                    if is_video
                    else ("document" if single.get("is_document") else "photo")
                )
                reused_file_id: str | None = None
                for channel in target_channels:
                    try:
                        send_kwargs: dict[str, Any] = {
                            "caption": None,
                            "supports_streaming": is_video,
                        }
                        if reused_file_id is not None:
                            send_kwargs["file_id"] = reused_file_id
                        sent_msg = await send_media_to_telegram(
                            context.bot,
                            [channel],
                            temp_path,
                            **send_kwargs,
                        )
                        if reused_file_id is None:
                            reused_file_id = extract_telegram_file_id(
                                sent_msg, media_kind
                            )
                        delivered_channels += 1
                    except Exception as e:
                        logger.error(f"Error sending single batch item: {e}")
                        await stats.record_error(
                            "telegram", f"Failed to send batch item: {str(e)}"
                        )
                        continue
            else:
                reused_group_ids: list[str | None] | None = None
                for channel in target_channels:
                    try:
                        media_group: list[
                            InputMediaPhoto | InputMediaVideo | InputMediaDocument
                        ] = []
                        for idx, item in enumerate(group):
                            reused_id = (
                                reused_group_ids[idx]
                                if reused_group_ids is not None
                                and idx < len(reused_group_ids)
                                else None
                            )
                            if reused_id is not None:
                                if item["media_type"] == "video":
                                    media_group.append(
                                        InputMediaVideo(
                                            reused_id, supports_streaming=True
                                        )
                                    )
                                elif item.get("is_document"):
                                    media_group.append(InputMediaDocument(reused_id))
                                else:
                                    media_group.append(InputMediaPhoto(reused_id))
                            else:
                                file_obj = cast(IO[bytes], item["file_obj"])
                                file_obj.seek(0)
                                media_group.append(
                                    cast(
                                        InputMediaPhoto
                                        | InputMediaVideo
                                        | InputMediaDocument,
                                        item["input_media"],
                                    )
                                )
                        sent_messages = await context.bot.send_media_group(
                            chat_id=channel, media=media_group
                        )
                        if (
                            reused_group_ids is None
                            and isinstance(sent_messages, (list, tuple))
                            and len(sent_messages) == len(group)
                        ):
                            extracted = [
                                extract_telegram_file_id(
                                    msg,
                                    "document"
                                    if item.get("is_document")
                                    else cast(str, item["media_type"]),
                                )
                                for msg, item in zip(sent_messages, group)
                            ]
                            if any(extracted):
                                reused_group_ids = extracted
                        delivered_channels += 1
                    except Exception as e:
                        logger.error(f"Error sending media group: {e}")
                        await stats.record_error(
                            "telegram", f"Failed to send media group: {str(e)}"
                        )
                        continue

            if not delivered_channels:
                continue

            await stats.record_post_published(delivered_channels)

            for item in group:
                file_path = cast(str, item["file_path"])
                media_type = cast(str, item["media_type"])
                base_name = cast(str, item["base_name"])
                user_metadata = cast(
                    dict[str, object] | None, item.get("user_metadata")
                )

                raw_source = user_metadata.get("source") if user_metadata else None
                await stats.record_approved(
                    media_type,
                    filename=base_name,
                    source=raw_source if isinstance(raw_source, str) else None,
                )
                if user_metadata and not user_metadata.get("notified"):
                    user_id = user_metadata.get("user_id")
                    if isinstance(user_id, int) and user_id not in notified_users:
                        text = (
                            "Отличные новости! Ваша фотография была одобрена и размещена в канале как часть пакета. Спасибо за ваш вклад!"
                            if media_type == "photo"
                            else "Отличные новости! Ваше видео было одобрено и размещено в канале как часть пакета. Спасибо за ваш вклад!"
                        )
                        await notify_user(context, user_id, text)
                        notified_users.add(user_id)
                    await storage.mark_notified(file_path)

                try:
                    await storage.delete_file(file_path, BUCKET_MAIN)
                except Exception as de:
                    logger.error(f"Failed to delete batch item {file_path}: {de}")

                sent_count += 1
        finally:
            _cleanup_prepared_batch_items(group)

    if sent_count:
        await db.decrement_batch_count(sent_count)
        await stats.record_batch_sent(len(target_channels))
    return sent_count


async def send_batch_command(
    update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Send all batch files from MinIO to the target channel."""
    message = _get_message(update)
    if message is None:
        return
    set_locale(resolve_locale(update))
    if not await check_admin_rights(update, context):
        return

    try:
        target_channels = context.bot_data.get("target_channel_ids")
        if not target_channels:
            await message.reply_text("Target channel ID not set!")
            return

        prompt = context.bot_data.get("prompt_target_channel")
        if prompt and len(target_channels) > 1:
            args = getattr(context, "args", None) or []
            if not args:
                await message.reply_text(
                    "Specify channels or 'all': " + " ".join(map(str, target_channels))
                )
                return
            if any(a.lower() == "all" for a in args):
                selected_channels = target_channels
            else:
                selected_channels = [c for c in args if c in target_channels]
            if not selected_channels:
                await message.reply_text("No valid channels specified.")
                return
            target_channels = selected_channels

        batch_files = await list_batch_files()
        if not batch_files:
            await message.reply_text("No items in batch!")
            return

        sent_count = await send_batch_to_channels(
            context, list(target_channels), batch_files=batch_files
        )
        if sent_count:
            await message.reply_text(f"Batch sent to channel! ({sent_count} items)")
        else:
            await message.reply_text("No items were sent.")
    except Exception as e:
        logger.error(f"Error sending batch: {e}")
        await stats.record_error("processing", f"Error sending batch: {str(e)}")
        await message.reply_text(f"Error sending batch: {str(e)}")
