"""Media deduplication helpers using perceptual and SHA-256 hashes."""

from __future__ import annotations

import hashlib
import re
import weakref
from collections.abc import Iterable
from typing import cast

import imagehash
from loguru import logger
from PIL import Image
from telegram_auto_poster.utils.db import ValkeyClient, _redis_key, get_redis_client

_HEX_HASH_RE = re.compile(r"^[0-9a-f]+$")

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


def hamming_distance(hash_a: str, hash_b: str) -> int | None:
    """Compute the Hamming distance between two equal-length hex hash strings.

    Returns ``None`` if either input is invalid or the two hashes have
    incompatible lengths or non-hexadecimal formats.
    """
    if not isinstance(hash_a, str) or not isinstance(hash_b, str):
        return None
    norm_a = hash_a.strip().lower()
    norm_b = hash_b.strip().lower()
    if not norm_a or not norm_b or len(norm_a) != len(norm_b):
        return None
    if not _HEX_HASH_RE.match(norm_a) or not _HEX_HASH_RE.match(norm_b):
        return None
    return (int(norm_a, 16) ^ int(norm_b, 16)).bit_count()


def find_near_duplicate(
    media_hash: str,
    existing_hashes: Iterable[str],
    *,
    threshold: int = 5,
) -> tuple[str, int] | None:
    """Find the closest hash in ``existing_hashes`` within ``threshold`` bits.

    Args:
        media_hash: Target hexadecimal perceptual hash.
        existing_hashes: Corpus of existing hash strings.
        threshold: Maximum inclusive Hamming distance to consider a duplicate.

    Returns:
        ``(matched_hash, distance)`` for the closest match, or ``None`` if
        no compatible hash falls within ``threshold``.

    """
    if not media_hash or threshold < 0:
        return None

    best: tuple[str, int] | None = None
    for candidate in existing_hashes:
        if isinstance(candidate, bytes):
            candidate_str = candidate.decode("utf-8", errors="ignore")
        elif isinstance(candidate, str):
            candidate_str = candidate
        else:
            continue

        dist = hamming_distance(media_hash, candidate_str)
        if dist is None or dist > threshold:
            continue
        if dist == 0:
            return candidate_str, 0
        if best is None or dist < best[1]:
            best = (candidate_str, dist)
    return best


def check_and_add_hash(
    media_hash: str,
    redis_client: ValkeyClient | None = None,
    *,
    threshold: int = 0,
) -> bool:
    """Add a hash to the approved corpus if no exact/near duplicate exists.

    Args:
        media_hash: Hash value of the media to store.
        redis_client: Optional redis client instance.
        threshold: Maximum inclusive Hamming distance for near-duplicate checks.
            Defaults to ``0`` (exact match only).

    Returns:
        ``True`` if the hash was newly added (or empty), ``False`` if an exact
        or near duplicate already existed or if the operation fails.

    """
    if not media_hash:
        return True
    if threshold > 0 and is_duplicate_hash(
        media_hash, redis_client=redis_client, threshold=threshold
    ):
        return False
    return add_approved_hash(media_hash, redis_client=redis_client)


def is_duplicate_hash(
    media_hash: str,
    redis_client: ValkeyClient | None = None,
    *,
    threshold: int = 0,
) -> bool:
    """Check if a media hash (or near-duplicate) exists in the approved corpus.

    Args:
        media_hash: Hash value to look up.
        redis_client: Optional redis client instance.
        threshold: Maximum inclusive Hamming distance to treat as duplicate.
            Defaults to ``0`` (exact ``SISMEMBER`` check only).

    Returns:
        ``True`` if an exact or near-duplicate hash is stored, ``False``
        otherwise. If the redis operation fails, ``False`` is returned.

    """
    if not media_hash:
        return False
    if redis_client is None:
        redis_client = get_redis_client()
    try:
        _migrate_legacy_deduplication_key(redis_client)
        key = deduplication_set_key()
        if redis_client.sismember(key, media_hash):
            return True
        if threshold > 0:
            existing = cast(Iterable[str], redis_client.smembers(key))
            return (
                find_near_duplicate(media_hash, existing, threshold=threshold)
                is not None
            )
        return False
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
