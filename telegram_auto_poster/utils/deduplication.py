"""Media deduplication helpers using perceptual and SHA-256 hashes."""

from __future__ import annotations

import hashlib
import threading
import time
import weakref
from collections.abc import Iterable
from dataclasses import dataclass
from typing import cast

import imagehash
from loguru import logger
from PIL import Image
from telegram_auto_poster.utils.db import ValkeyClient, _redis_key, get_redis_client

_SHA256_HEX_LENGTH = 64
_PARSED_HASH_CACHE_TTL_SECONDS = 30.0

LEGACY_DEDUPLICATION_SET_KEY = "telegram_auto_poster:media_hashes"
_migrated_clients: weakref.WeakKeyDictionary[object, set[str]] = (
    weakref.WeakKeyDictionary()
)


@dataclass
class _ParsedHashCacheEntry:
    """In-process cache of parsed perceptual hashes for one Valkey set."""

    client_ref: weakref.ReferenceType[object]
    scard: int
    loaded_at: float
    entries_by_len: dict[int, list[tuple[str, int]]]


_parsed_hash_cache_lock = threading.Lock()
_parsed_hash_cache: dict[tuple[int, str], _ParsedHashCacheEntry] = {}


def _clear_parsed_hash_cache() -> None:
    """Clear the in-process parsed perceptual hash cache."""
    with _parsed_hash_cache_lock:
        _parsed_hash_cache.clear()


def _invalidate_parsed_hash_cache(redis_client: object, key: str) -> None:
    """Invalidate the cached perceptual hashes for ``(redis_client, key)``."""
    cache_key = (id(redis_client), key)
    with _parsed_hash_cache_lock:
        _parsed_hash_cache.pop(cache_key, None)


def _parse_hex_hash(value: object) -> tuple[int, int] | None:
    """Validate and parse a plain hexadecimal hash string into ``(length, int_value)``.

    Rejects signs (``+``/``-``), hex prefixes (``0x``/``0X``), underscores, and
    non-ASCII characters so behavior matches strict ``^[0-9a-fA-F]+$`` validation
    without regex overhead.
    """
    if not isinstance(value, str):
        return None
    norm = value.strip()
    if not norm or not norm.isascii():
        return None
    if norm[0] in "+-" or "_" in norm or (len(norm) >= 2 and norm[1] in "xX"):
        return None
    try:
        return len(norm), int(norm, 16)
    except ValueError:
        return None


def _parse_perceptual_corpus(
    existing_hashes: Iterable[str],
) -> dict[int, list[tuple[str, int]]]:
    """Parse perceptual hashes from ``existing_hashes`` grouped by hex length.

    64-character SHA-256 video hashes are skipped because Hamming distance is
    meaningless for cryptographic digests.
    """
    entries_by_len: dict[int, list[tuple[str, int]]] = {}
    for candidate in existing_hashes:
        if isinstance(candidate, bytes):
            candidate_str = candidate.decode("utf-8", errors="ignore")
        elif isinstance(candidate, str):
            candidate_str = candidate
        else:
            continue

        parsed = _parse_hex_hash(candidate_str)
        if parsed is None:
            continue
        cand_len, cand_int = parsed
        if cand_len == _SHA256_HEX_LENGTH:
            continue
        entries_by_len.setdefault(cand_len, []).append((candidate_str, cand_int))
    return entries_by_len


def _get_cached_perceptual_entries(
    redis_client: ValkeyClient,
    key: str,
    target_len: int,
) -> list[tuple[str, int]] | None:
    """Return cached parsed ``(hash_str, int_val)`` entries for ``target_len``.

    Returns ``None`` when ``scard`` is unavailable or does not return a plain
    integer, signalling the caller to fall back to a direct ``smembers`` scan.
    """
    scard_fn = getattr(redis_client, "scard", None)
    if not callable(scard_fn):
        return None

    current_scard = scard_fn(key)
    if not isinstance(current_scard, int) or isinstance(current_scard, bool):
        return None
    if current_scard <= 0:
        _invalidate_parsed_hash_cache(redis_client, key)
        return []

    cache_key = (id(redis_client), key)
    now = time.monotonic()
    with _parsed_hash_cache_lock:
        entry = _parsed_hash_cache.get(cache_key)
        if (
            entry is not None
            and entry.client_ref() is redis_client
            and entry.scard == current_scard
            and (now - entry.loaded_at) < _PARSED_HASH_CACHE_TTL_SECONDS
        ):
            return entry.entries_by_len.get(target_len, [])

    existing = cast(Iterable[str], redis_client.smembers(key))
    entries_by_len = _parse_perceptual_corpus(existing)

    try:

        def _evict_cache_key(
            ref: object, _cache_key: tuple[int, str] = cache_key
        ) -> None:
            with _parsed_hash_cache_lock:
                cached = _parsed_hash_cache.get(_cache_key)
                if cached is not None and cached.client_ref is ref:
                    _parsed_hash_cache.pop(_cache_key, None)

        client_ref = weakref.ref(redis_client, _evict_cache_key)
    except TypeError:
        return entries_by_len.get(target_len, [])

    with _parsed_hash_cache_lock:
        _parsed_hash_cache[cache_key] = _ParsedHashCacheEntry(
            client_ref=client_ref,
            scard=current_scard,
            loaded_at=time.monotonic(),
            entries_by_len=entries_by_len,
        )
    return entries_by_len.get(target_len, [])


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
    try:
        with open(file_path, "rb") as f:
            return hashlib.file_digest(f, "sha256").hexdigest()
    except Exception as e:
        logger.error(f"Could not calculate hash for video {file_path}: {e}")
        return None


def hamming_distance(hash_a: str, hash_b: str) -> int | None:
    """Compute the Hamming distance between two equal-length hex hash strings.

    Returns ``None`` if either input is invalid or the two hashes have
    incompatible lengths or non-hexadecimal formats.
    """
    parsed_a = _parse_hex_hash(hash_a)
    if parsed_a is None:
        return None
    parsed_b = _parse_hex_hash(hash_b)
    if parsed_b is None or parsed_a[0] != parsed_b[0]:
        return None
    return (parsed_a[1] ^ parsed_b[1]).bit_count()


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

    parsed_target = _parse_hex_hash(media_hash)
    if parsed_target is None:
        return None
    target_len, target_int = parsed_target

    best: tuple[str, int] | None = None
    for candidate in existing_hashes:
        if isinstance(candidate, bytes):
            candidate_str = candidate.decode("utf-8", errors="ignore")
        elif isinstance(candidate, str):
            candidate_str = candidate
        else:
            continue

        norm_cand = candidate_str.strip()
        if len(norm_cand) != target_len or not norm_cand.isascii():
            continue
        if (
            norm_cand[0] in "+-"
            or "_" in norm_cand
            or (target_len >= 2 and norm_cand[1] in "xX")
        ):
            continue
        try:
            cand_int = int(norm_cand, 16)
        except ValueError:
            continue

        dist = (target_int ^ cand_int).bit_count()
        if dist > threshold:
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
            parsed_target = _parse_hex_hash(media_hash)
            if parsed_target is None:
                return False
            target_len, target_int = parsed_target
            # Cryptographic SHA-256 digests have no meaningful Hamming distance;
            # exact SISMEMBER above already handles video duplicates.
            if target_len == _SHA256_HEX_LENGTH:
                return False

            cached_entries = _get_cached_perceptual_entries(
                redis_client, key, target_len
            )
            if cached_entries is not None:
                for _, cand_int in cached_entries:
                    if (target_int ^ cand_int).bit_count() <= threshold:
                        return True
                return False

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
        key = deduplication_set_key()
        added = redis_client.sadd(key, media_hash) == 1
        if added:
            _invalidate_parsed_hash_cache(redis_client, key)
        return added
    except Exception as e:
        logger.error(f"Could not add hash to deduplication set: {e}")
        # Treat as not added on failure
        return False
