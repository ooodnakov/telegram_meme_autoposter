"""Media deduplication helpers using perceptual and SHA-256 hashes."""

from __future__ import annotations

import hashlib
import weakref

import imagehash
from loguru import logger
from PIL import Image
from telegram_auto_poster.utils.db import ValkeyClient, _redis_key, get_redis_client

LEGACY_DEDUPLICATION_SET_KEY = "telegram_auto_poster:media_hashes"
_migrated_clients: weakref.WeakKeyDictionary[object, set[str]] = (
    weakref.WeakKeyDictionary()
)


def deduplication_set_key() -> str:
    """Return the Redis set key that stores approved media hashes."""
    return _redis_key("dedup", "media_hashes")


def _migrate_legacy_deduplication_key(redis_client: ValkeyClient) -> None:
    """Atomically migrate the historical deduplication key once per client/prefix."""
    new_key = deduplication_set_key()
    old_key = LEGACY_DEDUPLICATION_SET_KEY
    if old_key == new_key:
        return

    migrated_for_client: set[str] | None = None
    try:
        migrated_for_client = _migrated_clients.get(redis_client)
        if migrated_for_client is not None and new_key in migrated_for_client:
            return
    except TypeError:
        migrated_for_client = None

    try:
        if redis_client.exists(old_key):
            if redis_client.renamenx(old_key, new_key):
                logger.info(
                    f"Migrated deduplication key from '{old_key}' to '{new_key}'"
                )
        try:
            _migrated_clients.setdefault(redis_client, set()).add(new_key)
        except TypeError:
            pass
    except Exception as e:
        logger.warning(f"Could not migrate legacy deduplication key: {e}")


def calculate_image_hash(file_path: str) -> str | None:
    """Calculate the perceptual hash of an image.

    Args:
        file_path: Path to the image file.

    Returns:
        The perceptual hash as a string, or ``None`` if the hash
        calculation fails.

    """
    try:
        with Image.open(file_path) as image:
            hash_value = imagehash.phash(image)
        return str(hash_value)
    except Exception as e:
        logger.error(f"Could not calculate hash for image {file_path}: {e}")
        return None


def calculate_video_hash(file_path: str) -> str | None:
    """Calculate the SHA-256 hash of a video file.

    Args:
        file_path: Path to the video file.

    Returns:
        The SHA-256 hash of the file as a hexadecimal string, or ``None``
        if the hash calculation fails.

    """
    hash_sha256 = hashlib.sha256()
    try:
        with open(file_path, "rb") as f:
            for chunk in iter(lambda: f.read(4096), b""):
                hash_sha256.update(chunk)
        return hash_sha256.hexdigest()
    except Exception as e:
        logger.error(f"Could not calculate hash for video {file_path}: {e}")
        return None


def check_and_add_hash(
    media_hash: str, redis_client: ValkeyClient | None = None
) -> bool:
    """Add a hash to the approved corpus if it is not already present.

    This is a compatibility wrapper around :func:`add_approved_hash`.

    Args:
        media_hash: Hash value of the media to store.
        redis_client: Optional redis client instance.

    Returns:
        ``True`` if the hash was newly added, ``False`` if it already
        existed or if the operation fails.

    """
    return add_approved_hash(media_hash, redis_client=redis_client)


def is_duplicate_hash(
    media_hash: str, redis_client: ValkeyClient | None = None
) -> bool:
    """Check if a media hash exists in the approved corpus.

    Args:
        media_hash: Hash value to look up.
        redis_client: Optional redis client instance.

    Returns:
        ``True`` if the hash is already stored, ``False`` otherwise. If
        the redis operation fails, ``False`` is returned.

    """
    if not media_hash:
        return False
    if redis_client is None:
        redis_client = get_redis_client()
    try:
        _migrate_legacy_deduplication_key(redis_client)
        return bool(redis_client.sismember(deduplication_set_key(), media_hash))
    except Exception as e:
        logger.error(f"Could not check hash in deduplication set: {e}")
        # Fail open, treat as not duplicate if Redis check fails
        return False


def add_approved_hash(
    media_hash: str, redis_client: ValkeyClient | None = None
) -> bool:
    """Store a media hash in the approved corpus.

    Args:
        media_hash: Hash value of the approved media.
        redis_client: Optional redis client instance.

    Returns:
        ``True`` if the hash was newly added or if `media_hash` is empty,
        ``False`` if the hash already existed or if storing fails.

    """
    if not media_hash:
        return True
    if redis_client is None:
        redis_client = get_redis_client()
    try:
        _migrate_legacy_deduplication_key(redis_client)
        return redis_client.sadd(deduplication_set_key(), media_hash) == 1
    except Exception as e:
        logger.error(f"Could not add hash to deduplication set: {e}")
        # Treat as not added on failure
        return False
