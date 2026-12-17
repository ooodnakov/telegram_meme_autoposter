"""Asynchronous MinIO storage helpers with submission metadata support."""

import asyncio
import os
import time
from collections.abc import Sequence
from datetime import timedelta
from inspect import iscoroutinefunction
from typing import Any, Mapping
from unittest.mock import MagicMock
from urllib.parse import urlparse

import aiohttp
import telegram_auto_poster.utils.stats as stats_module
from loguru import logger
from miniopy_async import Minio
from miniopy_async.commonconfig import CopySource
from miniopy_async.error import MinioException, S3Error
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    DOWNLOADS_PATH,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    TRASH_PATH,
    VIDEOS_PATH,
    get_config,
)
from telegram_auto_poster.utils.db import _redis_key, get_async_redis_client
from telegram_auto_poster.utils.timezone import now_utc

_NOT_FOUND_S3_CODES = frozenset({"NoSuchKey", "NoSuchObject", "NoSuchBucket"})
_PHOTO_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")
_VIDEO_EXTENSIONS = (".mp4", ".avi", ".mov", ".mkv", ".webm")


def _object_cache_key(bucket: str) -> str:
    """Return the Valkey sorted-set key for cached object names in ``bucket``."""
    return _redis_key("objects", bucket)


def _object_cache_populated_key(bucket: str) -> str:
    """Return the Valkey sentinel key marking ``bucket`` cache as fully synced."""
    return _redis_key("objects_populated", bucket)


def _minio_connection_params() -> tuple[str, bool, str, str, str]:
    """Build MinIO endpoint and credentials from runtime configuration."""
    config = get_config()
    minio_url = config.minio.url
    access_key = config.minio.access_key.get_secret_value()
    secret_key = config.minio.secret_key.get_secret_value()

    if minio_url:
        parsed = urlparse(minio_url)
        if not parsed.netloc:
            # Ensure a scheme is present so ``urlparse`` extracts the host correctly
            parsed = urlparse(f"http://{minio_url}")
        endpoint = parsed.netloc
        secure = parsed.scheme == "https"
        internal_url = f"{parsed.scheme}://{endpoint}"
    else:
        endpoint = f"{config.minio.host}:{config.minio.port}"
        secure = False
        internal_url = f"http://{endpoint}"

    return endpoint, secure, internal_url, access_key, secret_key


def _to_int(value: str | None) -> int | None:
    """Convert a string to ``int`` if not ``None``."""
    return int(value) if value is not None else None


def _to_optional_bool(value: object) -> bool | None:
    """Convert a stored boolean flag into ``True``, ``False``, or ``None``."""
    if isinstance(value, bool):
        return value
    if value is None:
        return None
    normalized = str(value).strip().lower()
    if normalized in {"1", "true", "yes"}:
        return True
    if normalized in {"0", "false", "no"}:
        return False
    return None


def _serialize_metadata_value(key: str, value: object) -> str:
    """Serialize a metadata field value for storage in a Valkey hash."""
    if key == "include_attribution" and isinstance(value, bool):
        return "1" if value else "0"
    return str(value)


def _metadata_candidates(object_name: str) -> list[str]:
    """Return ordered metadata lookup keys for ``object_name`` across known prefixes."""

    raw_candidates: list[str] = [object_name]
    trash_photos = f"{TRASH_PATH}/{PHOTOS_PATH}/"
    trash_videos = f"{TRASH_PATH}/{VIDEOS_PATH}/"
    scheduled_prefix = f"{SCHEDULED_PATH}/"
    photos_prefix = f"{PHOTOS_PATH}/"
    videos_prefix = f"{VIDEOS_PATH}/"
    downloads_prefix = f"{DOWNLOADS_PATH}/"

    if object_name.startswith(trash_photos):
        base = object_name[len(trash_photos) :]
        raw_candidates.extend(
            [
                f"{PHOTOS_PATH}/{base}",
                f"{SCHEDULED_PATH}/{base}",
                f"{DOWNLOADS_PATH}/{base}",
                base,
            ]
        )
    elif object_name.startswith(trash_videos):
        base = object_name[len(trash_videos) :]
        raw_candidates.extend(
            [
                f"{VIDEOS_PATH}/{base}",
                f"{SCHEDULED_PATH}/{base}",
                f"{DOWNLOADS_PATH}/{base}",
                base,
            ]
        )
    elif object_name.startswith(scheduled_prefix):
        base = object_name[len(scheduled_prefix) :]
        raw_candidates.extend(
            [
                f"{PHOTOS_PATH}/{base}",
                f"{VIDEOS_PATH}/{base}",
                f"{DOWNLOADS_PATH}/{base}",
                f"{TRASH_PATH}/{PHOTOS_PATH}/{base}",
                f"{TRASH_PATH}/{VIDEOS_PATH}/{base}",
                base,
            ]
        )
    elif object_name.startswith(photos_prefix):
        base = object_name[len(photos_prefix) :]
        raw_candidates.extend(
            [
                f"{SCHEDULED_PATH}/{base}",
                f"{DOWNLOADS_PATH}/{base}",
                f"{TRASH_PATH}/{PHOTOS_PATH}/{base}",
                base,
            ]
        )
    elif object_name.startswith(videos_prefix):
        base = object_name[len(videos_prefix) :]
        raw_candidates.extend(
            [
                f"{SCHEDULED_PATH}/{base}",
                f"{DOWNLOADS_PATH}/{base}",
                f"{TRASH_PATH}/{VIDEOS_PATH}/{base}",
                base,
            ]
        )
    elif object_name.startswith(downloads_prefix):
        base = object_name[len(downloads_prefix) :]
        raw_candidates.extend(
            [
                f"{PHOTOS_PATH}/{base}",
                f"{VIDEOS_PATH}/{base}",
                f"{SCHEDULED_PATH}/{base}",
                base,
            ]
        )
    elif "/" not in object_name:
        raw_candidates.extend(
            [
                f"{PHOTOS_PATH}/{object_name}",
                f"{VIDEOS_PATH}/{object_name}",
                f"{DOWNLOADS_PATH}/{object_name}",
                f"{SCHEDULED_PATH}/{object_name}",
                f"{TRASH_PATH}/{PHOTOS_PATH}/{object_name}",
                f"{TRASH_PATH}/{VIDEOS_PATH}/{object_name}",
            ]
        )

    candidates: list[str] = []
    seen: set[str] = set()
    for candidate in raw_candidates:
        if candidate and candidate not in seen:
            seen.add(candidate)
            candidates.append(candidate)
    return candidates


def _deserialize_submission_metadata(data: Mapping[str, str]) -> dict[str, object]:
    """Convert a Valkey hash dictionary into typed submission metadata."""
    return {
        "user_id": _to_int(data.get("user_id")),
        "chat_id": _to_int(data.get("chat_id")),
        "media_type": data.get("media_type"),
        "timestamp": data.get("timestamp"),
        "notified": data.get("notified") in {"True", "1"},
        "message_id": _to_int(data.get("message_id")),
        "hash": data.get("hash"),
        "review_chat_id": _to_int(data.get("review_chat_id")),
        "review_message_id": _to_int(data.get("review_message_id")),
        "group_id": data.get("group_id"),
        "caption": data.get("caption"),
        "source": data.get("source"),
        "ocr_text": data.get("ocr_text"),
        "ocr_status": data.get("ocr_status"),
        "ocr_error": data.get("ocr_error"),
        "ocr_checked_at": data.get("ocr_checked_at"),
        "ocr_duration_seconds": (
            float(data["ocr_duration_seconds"])
            if data.get("ocr_duration_seconds")
            else None
        ),
        "ocr_languages": data.get("ocr_languages"),
        "search_text": data.get("search_text"),
        "search_text_updated_at": data.get("search_text_updated_at"),
        "trashed_at": data.get("trashed_at"),
        "trash_expires_at": data.get("trash_expires_at"),
        "include_attribution": _to_optional_bool(data.get("include_attribution")),
    }


def _normalize_search_text_part(value: object) -> str:
    """Return a normalized searchable text fragment."""

    if value is None:
        return ""
    normalized = " ".join(str(value).strip().split())
    return normalized.casefold()


def build_submission_search_text(
    object_name: str, meta: Mapping[str, object] | None = None
) -> str:
    """Build a normalized search text cache for one stored object."""

    parts: list[str] = []
    seen: set[str] = set()
    for raw_part in (
        os.path.basename(object_name),
        meta.get("caption") if meta else None,
        meta.get("source") if meta else None,
        meta.get("ocr_text") if meta else None,
    ):
        part = _normalize_search_text_part(raw_part)
        if not part or part in seen:
            continue
        seen.add(part)
        parts.append(part)
    return " ".join(parts)


def _is_session_closed(session: object) -> bool:
    """Return ``True`` only when ``session.closed`` is explicitly boolean ``True``."""
    closed = getattr(session, "closed", False)
    return isinstance(closed, bool) and closed


class MinioStorage:
    """Wrapper around :class:`minio.Minio` providing convenience helpers.

    The class exposes a singleton interface used throughout the project to
    upload and download media files.  It also records timing information about
    storage operations for later analysis.

    Attributes:
        client (Minio): Underlying MinIO client instance.
        submission_metadata (dict): In-memory metadata indexed by object name.

    """

    _instance: "MinioStorage | None" = None
    _initialized: bool
    _http_session: aiohttp.ClientSession | None
    _http_session_loop: asyncio.AbstractEventLoop | None

    def __new__(cls, *args: object, **kwargs: object) -> "MinioStorage":
        """Implement the singleton pattern for the storage client."""
        if cls._instance is None:
            cls._instance = super(MinioStorage, cls).__new__(cls)
            cls._instance._initialized = False
            cls._instance._http_session = None
            cls._instance._http_session_loop = None
        return cls._instance

    def __init__(self, client: Minio | None = None) -> None:
        """Connect to MinIO and prepare buckets on first instantiation."""
        if self._initialized:
            return

        self._http_session = None
        self._http_session_loop = None

        try:
            endpoint, secure, self.internal_base_url, access_key, secret_key = (
                _minio_connection_params()
            )
            if client is not None:
                self.client: Minio = client
            else:
                logger.info(
                    f"Initializing MinIO client for {endpoint} (secure={secure})"
                )
                self.client = Minio(
                    endpoint,
                    access_key=access_key,
                    secret_key=secret_key,
                    secure=secure,
                )

            # Store metadata about submissions
            self.submission_metadata: dict[str, dict[str, object]] = {}

            logger.info("MinIO client initialized")

            # Ensure buckets exist
            try:
                loop = asyncio.get_running_loop()
                loop.create_task(self._ensure_bucket_exists(BUCKET_MAIN))
            except RuntimeError:
                asyncio.run(self._ensure_bucket_exists(BUCKET_MAIN))

            self._initialized = True
        except Exception as e:
            logger.error(f"Error initializing MinIO client: {e}")
            # Note: _stats_record_error is intentionally omitted here.
            # Calling valkey during module init (before event loop exists) causes
            # "RuntimeError: Event loop is closed" on Python 3.12+.
            # Errors are still logged via logger.error above.
            raise

    async def get_presigned_url(self, object_name: str) -> str | None:
        """Generate a presigned URL for an object.

        Args:
            object_name (str): Name of the object in the bucket.

        Returns:
            str | None: Time-limited URL or ``None`` if unavailable.

        """
        try:
            public_url = get_config().minio.public_url
            # Generate a presigned URL that expires in 7 days
            internal_url = await self.client.presigned_get_object(
                BUCKET_MAIN,
                object_name,
                expires=timedelta(days=7),
                response_headers={"response-content-disposition": "inline"},
                change_host=public_url,
            )

            return internal_url
        except Exception as e:
            logger.error(f"Failed to get presigned URL for '{object_name}': {e}")
            return None

    async def _ensure_bucket_exists(self, bucket_name: str) -> None:
        """Create the given bucket in MinIO if it has not been created yet.

        Args:
            bucket_name: Bucket to verify or create.

        """
        try:
            if not await self.client.bucket_exists(bucket_name):
                await self.client.make_bucket(bucket_name)
                logger.info(f"Created new bucket: {bucket_name}")
        except Exception as e:
            logger.error(f"Error creating bucket {bucket_name}: {e}")
            # Note: _stats_record_error is intentionally omitted here.
            # Calling valkey during module init (before event loop exists) causes
            # "RuntimeError: Event loop is closed" on Python 3.12+.
            # Errors are still logged via logger.error above.
            raise

    async def store_submission_metadata(
        self,
        object_name: str,
        user_id: int | None = None,
        chat_id: int | None = None,
        media_type: str | None = None,
        message_id: int | None = None,
        media_hash: str | None = None,
        group_id: str | None = None,
        caption: str | None = None,
        source: str | None = None,
        ocr_text: str | None = None,
        ocr_status: str | None = None,
        ocr_error: str | None = None,
        ocr_checked_at: str | None = None,
        ocr_duration_seconds: float | None = None,
        ocr_languages: str | None = None,
        include_attribution: bool | None = None,
    ) -> None:
        """Store information about who submitted a particular media object.

        The metadata is kept in memory for quick feedback to users and also
        mirrored in Valkey so it survives restarts.

        Args:
            object_name: Name of the object in MinIO.
            user_id: The Telegram ``user_id`` of the submitter.
            chat_id: The Telegram ``chat_id`` where the media was submitted.
            media_type: Type of media (``'photo'`` or ``'video'``).
            message_id: Optional Telegram ``message_id`` of the original
                submission.
            media_hash: Optional hash used for deduplication.
            group_id: Optional identifier for media groups/albums.
            caption: Optional caption suggestion.
            source: Optional identifier of the originating channel or user.

        """
        meta: dict[str, object] = {
            "user_id": user_id,
            "chat_id": chat_id,
            "media_type": media_type,
            "timestamp": now_utc().isoformat(),
            "notified": False,
            "message_id": message_id,
            "hash": media_hash,
            "group_id": group_id,
            "caption": caption,
            "source": source,
            "ocr_text": ocr_text,
            "ocr_status": ocr_status,
            "ocr_error": ocr_error,
            "ocr_checked_at": ocr_checked_at,
            "ocr_duration_seconds": ocr_duration_seconds,
            "ocr_languages": ocr_languages,
            "include_attribution": include_attribution,
        }
        meta["search_text"] = build_submission_search_text(object_name, meta)
        meta["search_text_updated_at"] = now_utc().isoformat()
        self.submission_metadata[object_name] = meta
        try:
            r = get_async_redis_client()
            await r.hset(
                _redis_key("submissions", object_name),
                mapping={
                    k: _serialize_metadata_value(k, v)
                    for k, v in meta.items()
                    if v is not None
                },
            )
        except Exception as e:
            logger.error(f"Failed to store submission metadata in Redis: {e}")
        logger.debug(
            "Stored metadata for {}: user_id={}, chat_id={}, message_id={}, group_id={}, caption={}, source={}".format(
                object_name,
                user_id,
                chat_id,
                message_id,
                group_id,
                caption,
                source,
            )
        )

    async def _resolve_and_get_submission_metadata(
        self, object_name: str
    ) -> tuple[str, dict[str, object] | None]:
        """Resolve the storage metadata key and return its metadata in one scan.

        Pipelines candidate ``HGETALL`` lookups into a single Valkey RTT when
        supported by the async client, falling back to sequential reads when a
        test double does not expose a compatible pipeline.
        """
        candidates = _metadata_candidates(object_name)

        try:
            r = get_async_redis_client()
            raw_rows: Sequence[Mapping[str, str]] | None = None
            pipeline_fn = getattr(r, "pipeline", None)
            if len(candidates) > 1 and callable(pipeline_fn):
                try:
                    pipe = pipeline_fn(transaction=False)
                except TypeError:
                    pipe = pipeline_fn()
                hgetall_fn = getattr(pipe, "hgetall", None)
                execute_fn = getattr(pipe, "execute", None)
                if callable(hgetall_fn) and callable(execute_fn):
                    for name in candidates:
                        hgetall_fn(_redis_key("submissions", name))
                    raw_rows = await execute_fn()

            if raw_rows is not None:
                for name, data in zip(candidates, raw_rows):
                    if data:
                        meta = _deserialize_submission_metadata(data)
                        self.submission_metadata[name] = meta
                        return name, meta
            else:
                for name in candidates:
                    data = await r.hgetall(_redis_key("submissions", name))
                    if data:
                        meta = _deserialize_submission_metadata(data)
                        self.submission_metadata[name] = meta
                        return name, meta

            for name in candidates:
                self.submission_metadata.pop(name, None)
            return object_name, None
        except Exception as e:
            logger.error(f"Failed to get submission metadata from Redis: {e}")

        for name in candidates:
            meta = self.submission_metadata.get(name)
            if meta:
                return name, meta
        return object_name, None

    async def get_submission_metadata(
        self, object_name: str
    ) -> dict[str, object] | None:
        """Return metadata for a stored object if available.

        Reads Valkey first so updates written by other processes are always
        observed, falling back to the local in-memory cache only when Valkey
        is unreachable.

        Args:
            object_name: Name of the object stored in MinIO.

        Returns:
            dict | None: Metadata dictionary or ``None`` if not found.

        """
        _, meta = await self._resolve_and_get_submission_metadata(object_name)
        return meta

    async def get_submission_metadata_bulk(
        self,
        object_names: Sequence[str],
        *,
        chunk_size: int = 500,
    ) -> list[dict[str, object] | None]:
        """Return metadata for multiple stored objects using pipelined Valkey reads."""

        if not object_names:
            return []

        names = list(object_names)
        results: list[dict[str, object] | None] = [None] * len(names)
        candidate_lists = [_metadata_candidates(name) for name in names]

        try:
            r = get_async_redis_client()
            pipeline_fn = getattr(r, "pipeline", None)
            if callable(pipeline_fn):
                step = max(1, chunk_size)
                for start in range(0, len(names), step):
                    chunk_candidates = candidate_lists[start : start + step]
                    try:
                        pipe = pipeline_fn(transaction=False)
                    except TypeError:
                        pipe = pipeline_fn()
                    hgetall_fn = getattr(pipe, "hgetall", None)
                    execute_fn = getattr(pipe, "execute", None)
                    if not callable(hgetall_fn) or not callable(execute_fn):
                        raise AttributeError("pipeline does not support hgetall")
                    for candidates in chunk_candidates:
                        for candidate in candidates:
                            hgetall_fn(_redis_key("submissions", candidate))
                    raw_responses = await execute_fn()
                    cursor = 0
                    for offset, candidates in enumerate(chunk_candidates):
                        slice_end = cursor + len(candidates)
                        candidate_rows = raw_responses[cursor:slice_end]
                        cursor = slice_end
                        found_meta: dict[str, object] | None = None
                        for candidate, data in zip(candidates, candidate_rows):
                            if data:
                                meta = _deserialize_submission_metadata(data)
                                self.submission_metadata[candidate] = meta
                                found_meta = meta
                                break
                        if found_meta is None:
                            for candidate in candidates:
                                self.submission_metadata.pop(candidate, None)
                        results[start + offset] = found_meta
                return results
        except AttributeError:
            pass
        except Exception as e:
            logger.error(f"Failed to bulk-get submission metadata from Redis: {e}")
            for idx, candidates in enumerate(candidate_lists):
                for candidate in candidates:
                    meta = self.submission_metadata.get(candidate)
                    if meta:
                        results[idx] = meta
                        break
            return results

        fetched = await asyncio.gather(
            *[self.get_submission_metadata(name) for name in names]
        )
        return list(fetched)

    async def resolve_submission_metadata_key(self, object_name: str) -> str:
        """Return the best metadata key for ``object_name``."""

        candidates = _metadata_candidates(object_name)
        try:
            r = get_async_redis_client()
            pipeline_fn = getattr(r, "pipeline", None)
            if len(candidates) > 1 and callable(pipeline_fn):
                try:
                    pipe = pipeline_fn(transaction=False)
                except TypeError:
                    pipe = pipeline_fn()
                exists_fn = getattr(pipe, "exists", None)
                execute_fn = getattr(pipe, "execute", None)
                if callable(exists_fn) and callable(execute_fn):
                    for name in candidates:
                        exists_fn(_redis_key("submissions", name))
                    raw_exists = await execute_fn()
                    for name, found in zip(candidates, raw_exists):
                        if found:
                            return name
                    return object_name

            for name in candidates:
                if await r.exists(_redis_key("submissions", name)):
                    return name
            return object_name
        except Exception as e:
            logger.error(f"Failed to resolve submission metadata key: {e}")

        for name in candidates:
            if name in self.submission_metadata:
                return name
        return object_name

    async def delete_submission_metadata(self, object_name: str) -> None:
        """Evict submission metadata for ``object_name`` from memory and Valkey."""

        storage_key = await self.resolve_submission_metadata_key(object_name)
        keys_to_remove = {object_name, storage_key}
        for key in keys_to_remove:
            self.submission_metadata.pop(key, None)
        try:
            r = get_async_redis_client()
            for key in keys_to_remove:
                await r.delete(_redis_key("submissions", key))
        except Exception as e:
            logger.error(f"Failed to delete submission metadata from Redis: {e}")

    async def _apply_submission_metadata_update(
        self,
        storage_key: str,
        meta: dict[str, object],
        fields: Mapping[str, object | None],
    ) -> dict[str, object]:
        """Apply field updates to already-resolved metadata and persist to Valkey."""

        normalized_fields: dict[str, object | None] = {}
        for key, value in fields.items():
            if key == "include_attribution" and value is not None:
                normalized_fields[key] = _to_optional_bool(value)
            else:
                normalized_fields[key] = value
        to_set = {k: v for k, v in normalized_fields.items() if v is not None}
        to_delete = [k for k, v in normalized_fields.items() if v is None]

        meta.update(to_set)
        for key in to_delete:
            meta.pop(key, None)

        should_refresh_search_text = (
            not isinstance(meta.get("search_text"), str)
            or not meta.get("search_text")
            or bool({"caption", "source", "ocr_text", "search_text"} & set(fields))
        )
        if should_refresh_search_text:
            meta["search_text"] = build_submission_search_text(storage_key, meta)
            meta["search_text_updated_at"] = now_utc().isoformat()
            to_set["search_text"] = meta["search_text"]
            to_set["search_text_updated_at"] = meta["search_text_updated_at"]

        self.submission_metadata[storage_key] = meta

        try:
            r = get_async_redis_client()
            redis_key = _redis_key("submissions", storage_key)
            try:
                pipe = r.pipeline(transaction=False)
            except TypeError:
                pipe = r.pipeline()
            has_commands = False
            if to_set:
                pipe.hset(
                    redis_key,
                    mapping={
                        k: _serialize_metadata_value(k, v) for k, v in to_set.items()
                    },
                )
                has_commands = True
            for field in to_delete:
                pipe.hdel(redis_key, field)
                has_commands = True
            if has_commands:
                await pipe.execute()
        except Exception as e:
            logger.error(f"Failed to update submission metadata in Redis: {e}")

        return meta

    async def update_submission_metadata(
        self, object_name: str, **fields: object | None
    ) -> dict[str, object]:
        """Update cached and persisted metadata for ``object_name``.

        ``None`` values remove the corresponding keys from the stored
        metadata.
        """

        storage_key, existing_meta = await self._resolve_and_get_submission_metadata(
            object_name
        )
        meta = dict(existing_meta) if existing_meta is not None else {}
        return await self._apply_submission_metadata_update(storage_key, meta, fields)

    async def refresh_submission_search_text(
        self, object_name: str
    ) -> dict[str, object] | None:
        """Rebuild the cached search text for ``object_name`` in memory and Redis."""

        storage_key, meta = await self._resolve_and_get_submission_metadata(object_name)
        if meta is None:
            return None
        return await self._apply_submission_metadata_update(
            storage_key,
            dict(meta),
            {"search_text": meta.get("search_text")},
        )

    async def mark_notified(self, object_name: str) -> bool:
        """Mark that the user has been notified about their submission.

        Args:
            object_name: Name of the object in MinIO.

        Returns:
            bool: ``True`` if metadata exists and was updated, ``False``
            otherwise.

        """
        storage_key, existing_meta = await self._resolve_and_get_submission_metadata(
            object_name
        )
        if not existing_meta:
            return False
        meta = dict(existing_meta)
        meta["notified"] = True
        self.submission_metadata[storage_key] = meta
        try:
            r = get_async_redis_client()
            await r.hset(_redis_key("submissions", storage_key), "notified", "1")
        except Exception as e:
            logger.error(f"Failed to mark notified in Redis: {e}")
        return True

    async def store_review_message(
        self, object_name: str, chat_id: int, message_id: int
    ) -> None:
        """Store Telegram review message identifiers for later editing."""
        storage_key, existing_meta = await self._resolve_and_get_submission_metadata(
            object_name
        )
        meta = dict(existing_meta) if existing_meta is not None else {}
        meta["review_chat_id"] = chat_id
        meta["review_message_id"] = message_id
        self.submission_metadata[storage_key] = meta
        try:
            r = get_async_redis_client()
            await r.hset(
                _redis_key("submissions", storage_key),
                mapping={
                    "review_chat_id": str(chat_id),
                    "review_message_id": str(message_id),
                },
            )
        except Exception as e:
            logger.error(f"Failed to store review message in Redis: {e}")
        logger.debug(f"Stored review message for {storage_key}: {chat_id}/{message_id}")

    async def get_review_message(self, object_name: str) -> tuple[int, int] | None:
        """Return stored review message identifiers if available."""
        meta = await self.get_submission_metadata(object_name)
        if not meta:
            return None
        chat_id_val = meta.get("review_chat_id")
        message_id_val = meta.get("review_message_id")
        if isinstance(chat_id_val, (int, str)) and isinstance(
            message_id_val, (int, str)
        ):
            return int(chat_id_val), int(message_id_val)
        return None

    async def upload_file(
        self,
        file_path: str,
        bucket: str | None = None,
        object_name: str | None = None,
        user_id: int | None = None,
        chat_id: int | None = None,
        message_id: int | None = None,
        media_hash: str | None = None,
        group_id: str | None = None,
        source: str | None = None,
    ) -> bool:
        """Upload a file to MinIO and record how long the operation took.

        Additional metadata about the submitting user is stored separately in
        Valkey for later feedback or auditing. The appropriate bucket and
        object name are determined automatically when not supplied.

        Args:
            file_path: Path to the local file.
            bucket: Bucket name (defaults to ``BUCKET_MAIN`` or based on
                extension).
            object_name: Name for the object in MinIO (defaults to the file
                name).
            user_id: Optional ``user_id`` of the submitter for feedback.
            chat_id: Optional ``chat_id`` where the submission was made.
            message_id: Optional Telegram ``message_id`` of the original
                submission.
            media_hash: Optional hash of the file for deduplication purposes.
            group_id: Optional identifier for media groups/albums.
            source: Optional channel or username of the submitter.

        Returns:
            bool: ``True`` if upload was successful, ``False`` otherwise.

        """
        start_time = time.time()
        try:
            # Determine bucket based on file extension if not provided
            if bucket is None:
                bucket = BUCKET_MAIN
            lower_path = file_path.lower()
            if lower_path.endswith(_PHOTO_EXTENSIONS):
                object_prefix = PHOTOS_PATH
                media_type = "photo"
            elif lower_path.endswith(_VIDEO_EXTENSIONS):
                object_prefix = VIDEOS_PATH
                media_type = "video"
            else:
                object_prefix = DOWNLOADS_PATH
                media_type = "document"

            # Use filename as object_name if not provided
            if object_name is None:
                object_name = os.path.basename(file_path)
            if "/" not in object_name:
                object_name = object_prefix + "/" + object_name

            logger.debug(f"Uploading {file_path} to {bucket}/{object_name}")
            await self.client.fput_object(
                bucket_name=bucket,
                object_name=object_name,
                file_path=file_path,
            )
            logger.debug(f"Uploaded {file_path} to {bucket}/{object_name}")
            await self._cache_add_object_if_populated(bucket, object_name)
            # Store submission metadata in-memory as well
            if any(
                x is not None
                for x in (user_id, chat_id, group_id, media_hash, message_id, source)
            ):
                await self.store_submission_metadata(
                    object_name,
                    user_id,
                    chat_id,
                    media_type,
                    message_id,
                    media_hash,
                    group_id,
                    source=source,
                )

            duration = time.time() - start_time
            await _stats_record_operation("upload", duration)
            return True
        except MinioException as e:
            logger.error(f"MinIO error uploading {file_path}: {e}")
            await _stats_record_error("storage", f"Failed to upload {file_path}: {e}")
            return False
        except Exception as e:
            logger.error(f"Error uploading {file_path}: {e}")
            await _stats_record_error(
                "storage", f"Unexpected error uploading {file_path}: {e}"
            )
            return False

    async def _is_object_cache_populated(self, r: Any, bucket: str) -> bool:
        """Return whether the bucket-wide object-list cache is populated."""
        return bool(await r.exists(_object_cache_populated_key(bucket)))

    async def _cache_add_object_if_populated(
        self, bucket: str, object_name: str
    ) -> None:
        """Insert ``object_name`` into the object cache only when already synced."""
        try:
            r = get_async_redis_client()
            if await self._is_object_cache_populated(r, bucket):
                await r.zadd(_object_cache_key(bucket), {object_name: 0})
        except Exception as e:  # pragma: no cover - cache is best effort
            logger.error(
                f"Failed to cache object list entry for {bucket}/{object_name}: {e}"
            )

    async def copy_file(
        self,
        source_name: str,
        dest_name: str,
        bucket_name: str = BUCKET_MAIN,
    ) -> bool:
        """Copy an object within ``bucket_name`` and update the object cache if populated."""
        if not source_name or not dest_name:
            raise ValueError("source_name and dest_name must be non-empty")
        if source_name == dest_name:
            raise ValueError("source_name and dest_name must be different")

        try:
            source = CopySource(bucket_name, source_name)
            await self.client.copy_object(bucket_name, dest_name, source)
            logger.debug(
                f"Copied {bucket_name}/{source_name} to {bucket_name}/{dest_name}"
            )
            await self._cache_add_object_if_populated(bucket_name, dest_name)
            return True
        except MinioException as e:
            logger.error(
                f"MinIO error copying {bucket_name}/{source_name} to {dest_name}: {e}"
            )
            await _stats_record_error(
                "storage",
                f"Failed to copy {bucket_name}/{source_name} to {dest_name}: {e}",
            )
            return False
        except Exception as e:
            logger.error(
                f"Error copying {bucket_name}/{source_name} to {dest_name}: {e}"
            )
            await _stats_record_error(
                "storage",
                f"Unexpected error copying {bucket_name}/{source_name} to {dest_name}: {e}",
            )
            return False

    async def move_file(
        self,
        source_name: str,
        dest_name: str,
        bucket_name: str = BUCKET_MAIN,
    ) -> bool:
        """Move an object within ``bucket_name`` while preserving submission metadata."""
        if not source_name or not dest_name:
            raise ValueError("source_name and dest_name must be non-empty")
        if source_name == dest_name:
            raise ValueError("source_name and dest_name must be different")

        if not await self.copy_file(source_name, dest_name, bucket_name=bucket_name):
            return False

        deleted = await self.delete_file(
            source_name, bucket_name, cleanup_metadata=False
        )
        if not deleted:
            logger.error(
                f"Failed to delete source {bucket_name}/{source_name} after copy to {dest_name}; rolling back destination"
            )
            await self.delete_file(dest_name, bucket_name, cleanup_metadata=False)
            return False

        return True

    async def download_file(
        self, object_name: str, bucket: str, file_path: str | None = None
    ) -> bool:
        """Download an object from MinIO to ``file_path`` and measure the duration.

        Args:
            object_name: Name of the object in MinIO.
            bucket: Bucket name.
            file_path: Destination local path (required).

        Returns:
            bool: ``True`` if download was successful, ``False`` otherwise.

        Raises:
            ValueError: If ``file_path`` is not provided.

        """
        if not file_path:
            raise ValueError("file_path must be provided to download_file()")

        start_time = time.time()
        try:
            await self.client.fget_object(
                bucket_name=bucket, object_name=object_name, file_path=file_path
            )
            logger.debug(f"Downloaded {bucket}/{object_name} to {file_path}")
            duration = time.time() - start_time
            await _stats_record_operation("download", duration)
            return True
        except MinioException as e:
            logger.error(f"MinIO error downloading {bucket}/{object_name}: {e}")
            await _stats_record_error(
                "storage", f"Failed to download {bucket}/{object_name}: {e}"
            )
            return False
        except Exception as e:
            logger.error(f"Error downloading {bucket}/{object_name}: {e}")
            await _stats_record_error(
                "storage", f"Unexpected error downloading {bucket}/{object_name}: {e}"
            )
            return False

    async def _get_http_session(self) -> aiohttp.ClientSession:
        """Return a reusable ``aiohttp.ClientSession`` bound to the active loop."""
        loop = asyncio.get_running_loop()
        session = getattr(self, "_http_session", None)
        session_loop = getattr(self, "_http_session_loop", None)
        if (
            session is not None
            and not _is_session_closed(session)
            and session_loop is loop
        ):
            return session

        if session is not None and not _is_session_closed(session):
            if session_loop is loop:
                close_fn = getattr(session, "close", None)
                if callable(close_fn):
                    await close_fn()

        session = aiohttp.ClientSession()
        self._http_session = session
        self._http_session_loop = loop
        return session

    async def close(self) -> None:
        """Close the reusable HTTP client session if open."""
        session = getattr(self, "_http_session", None)
        session_loop = getattr(self, "_http_session_loop", None)
        self._http_session = None
        self._http_session_loop = None
        if session is None or _is_session_closed(session):
            return
        try:
            current_loop = asyncio.get_running_loop()
        except RuntimeError:
            current_loop = None
        if session_loop is None or session_loop is current_loop:
            close_fn = getattr(session, "close", None)
            if callable(close_fn):
                await close_fn()

    async def get_object_data(self, object_name: str, bucket: str) -> bytes:
        """Return raw object data as bytes.

        Args:
            object_name: Name of the object in MinIO.
            bucket: Bucket name.

        Returns:
            bytes: The object's contents.

        """
        response = None
        session = await self._get_http_session()
        try:
            response = await self.client.get_object(
                bucket_name=bucket,
                object_name=object_name,
                session=session,
            )
            return await response.read()
        except S3Error as err:
            logger.error(f"Error getting object {bucket}/{object_name}: {err}")
            raise
        finally:
            if response is not None:
                if iscoroutinefunction(response.close):
                    await response.close()
                else:
                    response.close()
                if hasattr(response, "release_conn"):
                    release = response.release_conn
                    if iscoroutinefunction(release):
                        await release()
                    else:
                        release()

    async def delete_file(
        self,
        object_name: str,
        bucket: str,
        *,
        cleanup_metadata: bool = True,
    ) -> bool:
        """Remove an object from MinIO, evict cache, and optionally remove metadata.

        Args:
            object_name: Name of the object to delete.
            bucket: Bucket name.
            cleanup_metadata: When ``True`` (default), also clean submission
                metadata in memory and Valkey. Pass ``False`` during moves.

        Returns:
            bool: ``True`` if deletion was successful, ``False`` otherwise.

        """
        try:
            await self.client.remove_object(bucket_name=bucket, object_name=object_name)
            logger.debug(f"Deleted {bucket}/{object_name}")
            try:
                r = get_async_redis_client()
                await r.zrem(_object_cache_key(bucket), object_name)
            except Exception as e:  # pragma: no cover - cache is best effort
                logger.error(
                    f"Failed to evict object list entry for {bucket}/{object_name}: {e}"
                )
            if cleanup_metadata:
                await self.delete_submission_metadata(object_name)
            return True
        except MinioException as e:
            logger.error(f"MinIO error deleting {bucket}/{object_name}: {e}")
            await _stats_record_error(
                "storage", f"Failed to delete {bucket}/{object_name}: {e}"
            )
            return False
        except Exception as e:
            logger.error(f"Error deleting {bucket}/{object_name}: {e}")
            await _stats_record_error(
                "storage", f"Unexpected error deleting {bucket}/{object_name}: {e}"
            )
            return False

    async def list_files(
        self,
        bucket: str,
        prefix: str | None = None,
        *,
        offset: int = 0,
        limit: int | None = None,
    ) -> list[str]:
        """List objects in a bucket and record how long the listing took.

        Args:
            bucket: Bucket name.
            prefix: Optional prefix filter.
            offset: Number of leading objects to skip.
            limit: Maximum number of objects to return.

        Returns:
            list: List of object names.

        """
        start_time = time.time()
        cache_key = _object_cache_key(bucket)
        populated_key = _object_cache_populated_key(bucket)
        try:
            r = get_async_redis_client()
            if await self._is_object_cache_populated(r, bucket):
                if prefix:
                    min_val = f"[{prefix}"
                    max_val = f"({prefix}\U0010ffff"
                else:
                    min_val = "-"
                    max_val = "+"
                if limit is None:
                    cached = await r.zrangebylex(cache_key, min_val, max_val)
                    if offset:
                        cached = cached[offset:]
                else:
                    cached = await r.zrangebylex(
                        cache_key,
                        min_val,
                        max_val,
                        start=offset,
                        num=limit,
                    )
                duration = time.time() - start_time
                await _stats_record_operation("list", duration)
                return list(cached)
        except Exception as e:  # pragma: no cover - cache is best effort
            logger.debug(f"Redis unavailable for list_files: {e}")

        try:
            objects: list[str] = []
            results = self.client.list_objects(bucket, prefix=prefix, recursive=True)
            async for obj in results:
                # Some SDKs may yield None or incomplete entries; skip safely
                name = getattr(obj, "object_name", None) if obj is not None else None
                if not name:
                    logger.debug("Skipping null/incomplete object from list_objects")
                    continue
                objects.append(name)
                if limit is not None and len(objects) >= offset + limit:
                    break
            objects.sort()
            end = None if limit is None else offset + limit
            result = objects[offset:end]
            logger.debug(
                f"Listed {len(result)} objects in {bucket} with prefix {prefix}"
            )

            try:
                if prefix is None and offset == 0 and limit is None:
                    r = get_async_redis_client()
                    pipe = r.pipeline()
                    pipe.delete(cache_key)
                    if objects:
                        pipe.zadd(cache_key, {obj: 0 for obj in objects})
                    pipe.set(populated_key, "1")
                    await pipe.execute()
            except Exception as e:  # pragma: no cover - cache is best effort
                logger.error(
                    f"Failed to update cache for listing {bucket} with prefix {prefix}: {e}"
                )

            duration = time.time() - start_time
            await _stats_record_operation("list", duration)
            return result
        except MinioException as e:
            logger.error(
                f"MinIO error listing objects in {bucket} with prefix {prefix}: {e}"
            )
            await _stats_record_error(
                "storage",
                f"Failed to list objects in {bucket} with prefix {prefix}: {e}",
            )
            return []
        except Exception as e:
            logger.error(f"Error listing objects in {bucket} with prefix {prefix}: {e}")
            await _stats_record_error(
                "storage",
                f"Unexpected error listing objects in {bucket} with prefix {prefix}: {e}",
            )
            return []

    async def count_files(self, bucket: str, prefix: str | None = None) -> int:
        """Return the number of objects matching ``prefix`` in ``bucket``."""
        cache_key = _object_cache_key(bucket)
        try:
            r = get_async_redis_client()
            if await self._is_object_cache_populated(r, bucket):
                if prefix:
                    return await r.zlexcount(
                        cache_key, f"[{prefix}", f"({prefix}\U0010ffff"
                    )
                return await r.zcard(cache_key)
        except Exception as e:  # pragma: no cover - cache is best effort
            logger.debug(f"Redis unavailable for count_files: {e}")

        return len(await self.list_files(bucket, prefix=prefix))

    async def file_exists(self, object_name: str, bucket: str) -> bool:
        """Check if a file exists in MinIO by attempting to stat it.

        Returns ``False`` only when MinIO reports that the object or bucket
        does not exist (``NoSuchKey``, ``NoSuchObject``, ``NoSuchBucket``).
        All other storage or network errors are logged and re-raised so
        callers do not mistake outages for missing objects.

        Args:
            object_name: Name of the object.
            bucket: Bucket name.

        Returns:
            bool: ``True`` if file exists, ``False`` if absent.

        """
        try:
            await self.client.stat_object(bucket_name=bucket, object_name=object_name)
            return True
        except S3Error as err:
            if getattr(err, "code", None) in _NOT_FOUND_S3_CODES:
                return False
            logger.error(
                f"MinIO S3 error checking if {bucket}/{object_name} exists: {err}"
            )
            await _stats_record_error(
                "storage",
                f"Failed to check if {bucket}/{object_name} exists: {err}",
            )
            raise
        except Exception as e:
            logger.error(f"Error checking if {bucket}/{object_name} exists: {e}")
            await _stats_record_error(
                "storage",
                f"Unexpected error checking if {bucket}/{object_name} exists: {e}",
            )
            raise


async def _stats_record_error(scope: str, message: str) -> None:
    """Forward storage errors to the statistics collector if available."""
    if stats_module.stats and not isinstance(stats_module.stats, MagicMock):
        await stats_module.stats.record_error(scope, message)


async def _stats_record_operation(name: str, duration: float) -> None:
    """Forward storage operation timings to the statistics collector."""
    if stats_module.stats and not isinstance(stats_module.stats, MagicMock):
        await stats_module.stats.record_storage_operation(name, duration)


storage = MinioStorage()
