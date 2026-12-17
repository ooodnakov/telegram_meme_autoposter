"""Telethon-based client for monitoring source channels and forwarding media."""

import asyncio
import inspect
import os
import tempfile
import time
import uuid
from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from loguru import logger
from telethon import TelegramClient, events, types
from telethon.events.common import EventCommon

if TYPE_CHECKING:
    from loguru import Logger
    from telegram.ext import Application

from telegram_auto_poster.bot.handlers import (
    process_media_group,
    process_photo,
    process_video,
)
from telegram_auto_poster.config import (
    CONFIG,
    Config,
    apply_config_to_bot_data,
    reload_config_if_changed,
)
from telegram_auto_poster.utils import stats as stats_module
from telegram_auto_poster.utils.channel_analytics import (
    get_requested_channel_analytics_refresh,
    mark_channel_analytics_refresh_completed,
    refresh_channel_analytics_cache,
)
from telegram_auto_poster.utils.content_filter import evaluate_content_filter
from telegram_auto_poster.utils.deduplication import (
    calculate_image_hash,
    calculate_video_hash,
    is_duplicate_hash,
)
from telegram_auto_poster.utils.general import (
    RateLimiter,
    backoff_delay,
    cleanup_temp_file,
)

_VIDEO_MIME_EXTS: dict[str, str] = {
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "video/x-msvideo": "avi",
}

_IMAGE_MIME_EXTS: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}

_CONFIG_SYNC_INTERVAL_SECONDS = 2.0
_ALBUM_DOWNLOAD_CONCURRENCY = 5

_LINK_ENTITY_TYPES: tuple[type[Any], ...] = tuple(
    entity_type
    for entity_type in (
        getattr(types, "MessageEntityUrl", None),
        getattr(types, "MessageEntityTextUrl", None),
        getattr(types, "MessageEntityMention", None),
    )
    if entity_type is not None
)


def _extract_message_text(message: Any) -> str:
    """Return text or caption content from a Telethon message."""
    for attr in ("message", "raw_text", "text", "caption"):
        value = getattr(message, attr, None)
        if isinstance(value, str) and value.strip():
            return value
    return ""


def _message_has_links(message: Any) -> bool:
    """Return ``True`` when message entities contain links or mentions."""
    entities = getattr(message, "entities", None) or []
    if not _LINK_ENTITY_TYPES:
        return False
    return any(isinstance(entity, _LINK_ENTITY_TYPES) for entity in entities)


def _parse_channel_peer(channel: str) -> int | str:
    """Convert numeric channel ID strings into ``int`` peers for Telethon."""
    cleaned = channel.strip()
    if cleaned.lstrip("-").isdigit():
        return int(cleaned)
    return cleaned


class TelegramMemeClient:
    """Utility class that listens to Telegram channels using Telethon.

    Attributes:
        client (TelegramClient): Underlying Telethon client instance.
        application (Application): Telegram bot application used for
            processing.
        target_channels (list[str]): Channel usernames or IDs where media is forwarded.
        bot_chat_id (str): Chat ID of the controlling bot.
        selected_chats (list[str]): Channels to monitor for new media.

    """

    def __init__(self, application: "Application", config: Config) -> None:
        """Initialize the Telethon client and store configuration values.

        Args:
            application: PTB ``Application`` instance used for coordination.
            config: Typed configuration instance with credentials and channels.

        """
        self.client = TelegramClient(
            config.telegram.username,
            config.telegram.api_id,
            config.telegram.api_hash.get_secret_value(),
        )
        self.application = application
        self.target_channels = list(config.telegram.target_channels)
        self.bot_chat_id = config.bot.bot_chat_id
        self.selected_chats = list(config.chats.selected_chats)
        self._selected_chat_ids: set[int] = set()
        self._selected_chat_usernames: set[str] = set()
        self._last_config_sync_mono: float | None = None
        self._update_selected_chat_lookup(self.selected_chats)
        self._running = False
        self.rate_limiters: dict[int, RateLimiter] = {}
        self.rate_limit_config = config.rate_limit
        self.analytics_config = config.analytics

        if self.application and hasattr(self.application, "bot_data"):
            self.application.bot_data["telethon_client"] = self.client
            logger.info("TelegramClient instance stored in application.bot_data")
        else:
            logger.error(
                "Could not store client in application.bot_data - application not ready"
            )

        logger.info("TelegramClient instance created")

    def _update_selected_chat_lookup(self, channels: list[str]) -> None:
        """Cache selected chats for quick membership tests."""

        self.selected_chats = channels
        ids: set[int] = set()
        usernames: set[str] = set()
        for channel in channels:
            cleaned = channel.strip()
            if not cleaned:
                continue
            if cleaned.lstrip("-").isdigit():
                try:
                    channel_id = int(cleaned)
                except ValueError:
                    continue
                ids.add(channel_id)
                ids.add(abs(channel_id))
            else:
                usernames.add(cleaned.lstrip("@").lower())
        self._selected_chat_ids = ids
        self._selected_chat_usernames = usernames

    def _sync_runtime_config(self) -> None:
        """Reload ``config.ini`` when modified on disk and sync client/bot state."""
        self._last_config_sync_mono = time.monotonic()
        try:
            changed, cfg = reload_config_if_changed()
        except Exception as exc:
            logger.warning(f"Failed to reload runtime config: {exc}")
            return

        if not changed:
            return

        self.target_channels = list(cfg.telegram.target_channels)
        updated_chats = list(cfg.chats.selected_chats)
        if updated_chats != self.selected_chats:
            rendered = ", ".join(updated_chats) if updated_chats else "<empty>"
            logger.info(f"Selected chats updated from config.ini: {rendered}")
            self._update_selected_chat_lookup(updated_chats)
        self.analytics_config = cfg.analytics
        if cfg.rate_limit != self.rate_limit_config:
            self.rate_limit_config = cfg.rate_limit
            self.rate_limiters.clear()

        bot_data = getattr(self.application, "bot_data", None)
        if isinstance(bot_data, dict):
            apply_config_to_bot_data(bot_data, cfg)

    async def _refresh_selected_chats(self, *, force: bool = False) -> None:
        """Reload ``config.ini`` when modified on disk to refresh monitored chats."""

        now = time.monotonic()
        if (
            not force
            and self._last_config_sync_mono is not None
            and (now - self._last_config_sync_mono) < _CONFIG_SYNC_INTERVAL_SECONDS
        ):
            return
        self._sync_runtime_config()

    def _matches_selected_chat_id(self, candidate_id: object) -> bool:
        """Return ``True`` if ``candidate_id`` matches a configured numeric chat ID."""
        if not isinstance(candidate_id, int) or isinstance(candidate_id, bool):
            return False
        if (
            candidate_id in self._selected_chat_ids
            or abs(candidate_id) in self._selected_chat_ids
        ):
            return True
        if candidate_id < -1_000_000_000_000:
            bare_id = -candidate_id - 1_000_000_000_000
            if bare_id in self._selected_chat_ids:
                return True
        return False

    async def _is_selected_chat(self, event: EventCommon) -> bool:
        """Return ``True`` when the event is from a monitored chat."""

        await self._refresh_selected_chats()

        event_chat_id = getattr(event, "chat_id", None)
        if self._matches_selected_chat_id(event_chat_id):
            return True

        chat = getattr(event, "chat", None)
        if chat is not None:
            if self._matches_selected_chat_id(getattr(chat, "id", None)):
                return True
            username = getattr(chat, "username", None)
            if (
                isinstance(username, str)
                and username.lower() in self._selected_chat_usernames
            ):
                return True
            return False

        if not self._selected_chat_usernames and isinstance(event_chat_id, int):
            return False

        if not self._selected_chat_ids and not self._selected_chat_usernames:
            return False

        chat = await event.get_chat()
        if self._matches_selected_chat_id(getattr(chat, "id", None)):
            return True

        username = getattr(chat, "username", None)
        if (
            isinstance(username, str)
            and username.lower() in self._selected_chat_usernames
        ):
            return True
        return False

    async def _channel_analytics_refresh_loop(self) -> None:
        """Refresh cached Telegram-provided channel analytics while connected."""

        poll_interval_seconds = 5.0
        next_refresh_at = 0.0
        failure_count = 0
        max_interval_seconds = float(
            max(60, self.analytics_config.refresh_interval_minutes * 60)
        )
        while self._running:
            self._sync_runtime_config()
            max_interval_seconds = float(
                max(60, self.analytics_config.refresh_interval_minutes * 60)
            )
            if not self.analytics_config.enabled:
                await asyncio.sleep(poll_interval_seconds)
                continue
            request_id = None
            force_refresh = False
            try:
                request_id = await get_requested_channel_analytics_refresh()
                force_refresh = request_id is not None
                if force_refresh or time.monotonic() >= next_refresh_at:
                    result = await refresh_channel_analytics_cache(
                        self.client,
                        self.target_channels,
                        force=force_refresh,
                        max_age_seconds=self.analytics_config.refresh_interval_minutes
                        * 60,
                    )
                    if request_id is not None:
                        await mark_channel_analytics_refresh_completed(request_id)

                    raw_channels = (
                        result.get("channels", []) if isinstance(result, dict) else []
                    )
                    channels_result = (
                        raw_channels if isinstance(raw_channels, list) else []
                    )
                    all_failed = bool(channels_result) and all(
                        isinstance(item, dict) and bool(item.get("error"))
                        for item in channels_result
                    )
                    if all_failed:
                        failure_count += 1
                        delay = backoff_delay(
                            failure_count,
                            base=30.0,
                            cap=max_interval_seconds,
                            jitter=0.0,
                        )
                        next_refresh_at = time.monotonic() + delay
                    else:
                        failure_count = 0
                        next_refresh_at = time.monotonic() + max_interval_seconds
            except asyncio.CancelledError:  # pragma: no cover - task cancellation
                raise
            except Exception as exc:  # pragma: no cover - network dependent
                failure_count += 1
                delay = backoff_delay(
                    failure_count,
                    base=30.0,
                    cap=max_interval_seconds,
                    jitter=0.0,
                )
                next_refresh_at = time.monotonic() + delay
                logger.warning(
                    f"Failed to refresh Telegram channel analytics cache "
                    f"(retrying in {delay:.1f}s): {exc}"
                )
                if request_id is not None:
                    try:
                        await mark_channel_analytics_refresh_completed(request_id)
                    except Exception as clear_exc:
                        logger.warning(
                            f"Failed to clear analytics refresh request {request_id}: {clear_exc}"
                        )
            await asyncio.sleep(poll_interval_seconds)

    async def _check_rate_limit(self, chat_id: int, log: "Logger") -> bool:
        """Acquire a token from the rate limiter for the given chat.

        Returns ``True`` if processing should continue, ``False`` otherwise.
        """
        limiter = self.rate_limiters.setdefault(
            chat_id,
            RateLimiter(
                rate=self.rate_limit_config.rate,
                capacity=self.rate_limit_config.capacity,
            ),
        )
        if not await limiter.acquire(drop=True):
            log.warning("Rate limit exceeded")
            if stats_module.stats:
                await stats_module.stats.record_rate_limit_drop()
            return False
        return True

    @staticmethod
    def _classify_message_media(
        message: types.Message,
    ) -> tuple[str, Any, str] | None:
        """Classify supported photo/video media from a Telethon message.

        Returns ``(media_type, media_obj, download_ext)`` or ``None`` when the
        message has no supported media (e.g. text-only, stickers, voice notes,
        audio files, PDFs, or archives).
        """
        media = getattr(message, "media", None)
        if isinstance(media, types.MessageMediaPhoto) and getattr(media, "photo", None):
            return ("photo", media.photo, "jpg")

        if isinstance(media, types.MessageMediaDocument) and getattr(
            media, "document", None
        ):
            doc = media.document
            attributes = getattr(doc, "attributes", None) or []
            if any(
                isinstance(
                    attr,
                    (types.DocumentAttributeSticker, types.DocumentAttributeAudio),
                )
                for attr in attributes
            ):
                return None

            mime_type = (getattr(doc, "mime_type", None) or "").lower()
            is_video = mime_type.startswith("video/") or any(
                isinstance(attr, types.DocumentAttributeVideo) for attr in attributes
            )
            if is_video:
                ext = _VIDEO_MIME_EXTS.get(mime_type, "mp4")
                return ("video", doc, ext)

            if mime_type in _IMAGE_MIME_EXTS:
                return ("photo", doc, _IMAGE_MIME_EXTS[mime_type])

        return None

    async def _download_media(
        self,
        message: types.Message,
        log: "Logger",
        *,
        chat_id: int | None = None,
    ) -> tuple["Logger", tuple[str, str, str] | None]:
        """Download supported media from a message into a managed temp file.

        Returns a tuple of ``(log, file_info)`` where ``file_info`` is
        ``(temp_path, object_basename, media_type)``. ``file_info`` is ``None``
        if the message doesn't contain supported photo or video media.
        """
        media_info = self._classify_message_media(message)
        if not media_info:
            return log, None

        media_type, media_obj, download_ext = media_info
        log = log.bind(media_type=media_type)

        resolved_chat_id = (
            chat_id if chat_id is not None else getattr(message, "chat_id", None)
        )
        chat_part = (
            str(abs(resolved_chat_id))
            if isinstance(resolved_chat_id, int)
            else "unknown"
        )
        msg_id = getattr(message, "id", "0")
        output_ext = "jpg" if media_type == "photo" else "mp4"
        object_basename = (
            f"{media_type}_{chat_part}_{msg_id}_{uuid.uuid4().hex[:8]}.{output_ext}"
        )

        temp_file = tempfile.NamedTemporaryFile(
            delete=False,
            prefix=f"{media_type}_{chat_part}_{msg_id}_",
            suffix=f".{download_ext}",
        )
        file_path = temp_file.name
        temp_file.close()

        try:
            if stats_module.stats:
                await stats_module.stats.record_received(media_type)
            downloaded = await self.client.download_media(media_obj, file=file_path)
            if (
                isinstance(downloaded, str)
                and downloaded != file_path
                and os.path.exists(downloaded)
            ):
                cleanup_temp_file(file_path)
                file_path = downloaded
        except Exception:
            cleanup_temp_file(file_path)
            raise

        return log, (file_path, object_basename, media_type)

    async def _compute_and_check_duplicate(
        self,
        file_path: str,
        basename: str,
        media_type: str,
        source_name: str,
        log: "Logger",
    ) -> tuple[bool, str | None]:
        """Hash a downloaded file in a worker thread and check duplicate status."""
        hash_func = (
            calculate_image_hash if media_type == "photo" else calculate_video_hash
        )
        media_hash = await asyncio.to_thread(hash_func, file_path)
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
            log.info(
                f"Duplicate {media_type} detected from channel, hash: {media_hash}. Skipping."
            )
            if stats_module.stats:
                await stats_module.stats.record_rejected(
                    media_type, filename=basename, source=source_name
                )
            return True, media_hash
        return False, media_hash

    async def _filter_and_record(
        self,
        messages: Sequence[Any],
        source_name: str,
        log: "Logger",
    ) -> bool:
        """Evaluate incoming messages against ``CONFIG.filter`` and record drops."""
        filter_cfg = CONFIG.filter
        combined_text = "\n".join(
            text for text in (_extract_message_text(msg) for msg in messages) if text
        )
        has_buttons = any(bool(getattr(msg, "reply_markup", None)) for msg in messages)
        has_links = any(_message_has_links(msg) for msg in messages)
        result = evaluate_content_filter(
            text=combined_text or None,
            has_buttons=has_buttons,
            has_links=has_links,
            enabled=filter_cfg.enabled,
            stop_words=filter_cfg.stop_words,
            stop_regex=filter_cfg.stop_regex,
            skip_links=filter_cfg.skip_links,
            skip_buttons=filter_cfg.skip_buttons,
            skip_erid=filter_cfg.skip_erid,
        )
        if not result.blocked:
            return False
        log.info(
            f"Filtered incoming post from {source_name} ({result.reason}). Skipping."
        )
        if stats_module.stats:
            await stats_module.stats.record_filtered_ad(source=source_name)
        return True

    async def _get_source_name(self, event: EventCommon) -> str:
        """Return a human-readable name for the originating chat."""
        chat = event.chat if getattr(event, "chat", None) else await event.get_chat()
        return (
            getattr(chat, "username", None)
            or getattr(chat, "title", None)
            or str(event.chat_id)
        )

    async def _handle_album_event(self, event: events.Album.Event) -> None:
        """Process an incoming Telethon album event."""
        if not any(
            self._classify_message_media(msg) for msg in getattr(event, "messages", [])
        ):
            return
        if not await self._is_selected_chat(event):
            return
        log = logger.bind(chat_id=event.chat_id, grouped_id=event.grouped_id)
        if not await self._check_rate_limit(event.chat_id, log):
            return

        source_name = await self._get_source_name(event)
        if await self._filter_and_record(
            getattr(event, "messages", []), source_name, log
        ):
            return

        messages = list(getattr(event, "messages", []))
        files: list[tuple[str, str, str]] = []
        media_hashes: dict[str, str | None] = {}
        downloaded_paths: list[str] = []
        downloaded_any = False
        sem = asyncio.Semaphore(_ALBUM_DOWNLOAD_CONCURRENCY)

        async def _download_and_check_item(
            message: Any,
        ) -> tuple[tuple[str, str, str] | None, str | None]:
            nonlocal downloaded_any
            async with sem:
                item_log, file_info = await self._download_media(
                    message, log, chat_id=event.chat_id
                )
                if not file_info:
                    return None, None
                downloaded_any = True
                path, basename, media_type = file_info
                downloaded_paths.append(path)
                is_dup, media_hash = await self._compute_and_check_duplicate(
                    path, basename, media_type, source_name, item_log
                )
                if is_dup:
                    cleanup_temp_file(path)
                    return None, None
                return file_info, media_hash

        try:
            results = await asyncio.gather(
                *(_download_and_check_item(message) for message in messages),
                return_exceptions=True,
            )
            first_error: BaseException | None = None
            for result in results:
                if isinstance(result, BaseException):
                    if first_error is None:
                        first_error = result
                    continue
                file_info, media_hash = result
                if not file_info:
                    continue
                _, basename, _ = file_info
                files.append(file_info)
                media_hashes[basename] = media_hash
            if first_error is not None:
                raise first_error
            if files:
                if stats_module.stats:
                    for _ in files:
                        await stats_module.stats.record_submission(source_name)
                await process_media_group(
                    "New post found with grouped media",
                    files,
                    self.bot_chat_id,
                    self.application,
                    user_metadata={"source": source_name},
                    media_hashes=media_hashes,
                )
        except Exception:
            log.exception("Failed to handle album")
        finally:
            for path in downloaded_paths:
                cleanup_temp_file(path)
            if not downloaded_any:
                log.info("New non photo/video album in channel")

    async def _handle_new_message_event(self, event: events.NewMessage.Event) -> None:
        """Process an incoming Telethon single message event."""
        if getattr(event.message, "grouped_id", None):
            return
        if not self._classify_message_media(event.message):
            return
        if not await self._is_selected_chat(event):
            return
        log = logger.bind(chat_id=event.chat_id, message_id=event.id)
        if not await self._check_rate_limit(event.chat_id, log):
            return

        source_name = await self._get_source_name(event)
        if await self._filter_and_record([event.message], source_name, log):
            return

        path: str | None = None
        try:
            log, file_info = await self._download_media(
                event.message, log, chat_id=event.chat_id
            )
            if file_info:
                path, basename, media_type = file_info
                is_dup, media_hash = await self._compute_and_check_duplicate(
                    path, basename, media_type, source_name, log
                )
                if is_dup:
                    return
                if stats_module.stats:
                    await stats_module.stats.record_submission(source_name)
                if media_type == "photo":
                    await process_photo(
                        "New post found with image",
                        path,
                        basename,
                        self.bot_chat_id,
                        self.application,
                        user_metadata={"source": source_name},
                        media_hash=media_hash,
                    )
                elif media_type == "video":
                    await process_video(
                        "New post found with video",
                        path,
                        basename,
                        self.bot_chat_id,
                        self.application,
                        user_metadata={"source": source_name},
                        media_hash=media_hash,
                    )
        except Exception:
            log.exception("Failed to handle message")
        finally:
            cleanup_temp_file(path)

    async def start(self) -> None:
        """Start the client and maintain the connection with retries."""
        self._running = True

        @self.client.on(events.Album())
        async def handle_album(
            event: events.Album.Event,
        ) -> None:  # pragma: no cover - telemetry
            await self._handle_album_event(event)

        @self.client.on(events.NewMessage())
        async def handle_new_message(
            event: events.NewMessage.Event,
        ) -> None:  # pragma: no cover - telemetry
            await self._handle_new_message_event(event)

        retry = 0
        while self._running:
            analytics_task: asyncio.Task[None] | None = None
            try:
                start_result = self.client.start()
                if inspect.isawaitable(start_result):
                    await start_result
                await self._refresh_selected_chats(force=True)
                logger.info("TelegramClient started successfully")
                analytics_task = asyncio.create_task(
                    self._channel_analytics_refresh_loop()
                )
                # Resolve and log monitored channels after connecting
                for ch in self.selected_chats:
                    try:
                        channel = await self.client.get_entity(_parse_channel_peer(ch))
                        title = (
                            getattr(channel, "title", None)
                            or getattr(channel, "username", None)
                            or str(ch)
                        )
                        logger.info(f"Listening for messages in {title}")
                    except Exception as e:  # pragma: no cover - network resolution
                        logger.warning(f"Failed to resolve channel {ch}: {e}")
                retry = 0
                await self.client.run_until_disconnected()
            except asyncio.CancelledError:  # pragma: no cover - task cancellation
                break
            except Exception as e:
                retry += 1
                delay = backoff_delay(retry, cap=300)
                logger.bind(retry_count=retry).warning(
                    f"Client disconnected, retrying in {delay:.1f}s: {e}"
                )
                if stats_module.stats:
                    await stats_module.stats.record_client_reconnect()
                await asyncio.sleep(delay)
            finally:
                if analytics_task is not None:
                    analytics_task.cancel()
                    await asyncio.gather(analytics_task, return_exceptions=True)

    async def stop(self) -> None:
        """Disconnect the Telethon client."""
        self._running = False
        if self.client.is_connected():
            await self.client.disconnect()
        logger.info("TelegramClient disconnected")
