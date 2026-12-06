"""Valkey/Redis client utilities and scheduled post helpers."""

from __future__ import annotations

import asyncio
import json
import time
from typing import TYPE_CHECKING, Any, cast

from loguru import logger
from telegram_auto_poster.config import CONFIG
from valkey.exceptions import ResponseError, ValkeyError, WatchError

if TYPE_CHECKING:  # pragma: no cover - imported only for type checking
    from collections.abc import Awaitable, Mapping

    from valkey import Valkey as _SyncValkey
    from valkey.asyncio import Valkey as _AsyncValkey

    class ValkeyClient(_SyncValkey):
        def get(self, name: Any) -> str | None: ...  # type: ignore[override]

    class AsyncValkeyClient(_AsyncValkey):
        def eval(
            self, script: str, numkeys: int, *keys_and_args: Any
        ) -> Awaitable[Any]: ...  # type: ignore[override]
        def hgetall(self, name: str) -> Awaitable[dict[str, str]]: ...  # type: ignore[override]
        def hset(
            self,
            name: str,
            key: str | None = None,
            value: str | None = None,
            mapping: Mapping[Any, Any] | None = None,
            items: list[Any] | None = None,
        ) -> Awaitable[int]: ...  # type: ignore[override]
        def hget(self, name: str, key: str) -> Awaitable[str | None]: ...  # type: ignore[override]
        def hincrby(self, name: str, key: str, amount: int = 1) -> Awaitable[int]: ...  # type: ignore[override]
        def lpush(self, name: str, *values: Any) -> Awaitable[int]: ...  # type: ignore[override]
        def ltrim(self, name: str, start: int, end: int) -> Awaitable[str]: ...
        def lrange(self, name: str, start: int, end: int) -> Awaitable[list[str]]: ...  # type: ignore[override]
        def llen(self, name: str) -> Awaitable[int]: ...  # type: ignore[override]
        def sadd(self, name: str, *values: Any) -> Awaitable[int]: ...  # type: ignore[override]
        def scard(self, name: str) -> Awaitable[int]: ...  # type: ignore[override]
        def smembers(self, name: str) -> Awaitable[set[str]]: ...  # type: ignore[override]
else:  # pragma: no cover - fall back to ``Any`` when dependency missing
    ValkeyClient = Any  # type: ignore[misc]
    AsyncValkeyClient = Any  # type: ignore[misc]

Valkey: Any | None = None
AsyncValkey: Any | None = None

_redis_client: ValkeyClient | None = None
_async_redis_client: AsyncValkeyClient | None = None
_async_redis_client_loop: asyncio.AbstractEventLoop | None = None

EVENT_HISTORY_LIMIT = 200

_DECREMENT_BATCH_SCRIPT = """
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local updated = current - tonumber(ARGV[1])
if updated < 0 then
    updated = 0
end
redis.call('SET', KEYS[1], tostring(updated))
return updated
"""


def get_redis_client() -> ValkeyClient:
    """Return a singleton instance of the Valkey (Redis) client.

    Returns:
        Valkey: Connected Valkey client instance.

    """
    global _redis_client
    if _redis_client is None:
        global Valkey
        if Valkey is None:  # Import here so monkeypatching works
            from valkey import Valkey as _Valkey

            Valkey = _Valkey

        valkey_host = CONFIG.valkey.host
        valkey_port = CONFIG.valkey.port
        valkey_pass = CONFIG.valkey.password.get_secret_value()
        _redis_client = cast(
            ValkeyClient,
            Valkey(
                host=valkey_host,
                port=valkey_port,
                password=valkey_pass,
                decode_responses=True,
            ),
        )
    else:
        # When using fakeredis in tests, ensure a clean database for each call
        if _redis_client.__class__.__module__.startswith("fakeredis"):
            _redis_client.flushdb()
    assert _redis_client is not None
    return _redis_client


def get_async_redis_client() -> AsyncValkeyClient:
    """Return an async Valkey client safe for the active event loop."""
    global _async_redis_client, _async_redis_client_loop
    try:
        current_loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None

    needs_new = _async_redis_client is None
    if not needs_new:
        if (
            _async_redis_client_loop is not None
            and _async_redis_client_loop.is_closed()
        ):
            needs_new = True
        elif _async_redis_client_loop is not current_loop:
            needs_new = True

    if needs_new:
        global AsyncValkey
        if AsyncValkey is None:  # Import here so monkeypatching works
            from valkey.asyncio import Valkey as _AsyncValkey

            AsyncValkey = _AsyncValkey

        valkey_host = CONFIG.valkey.host
        valkey_port = CONFIG.valkey.port
        valkey_pass = CONFIG.valkey.password.get_secret_value()
        _async_redis_client = cast(
            AsyncValkeyClient,
            AsyncValkey(
                host=valkey_host,
                port=valkey_port,
                password=valkey_pass,
                decode_responses=True,
            ),
        )
        _async_redis_client_loop = current_loop
    assert _async_redis_client is not None
    return _async_redis_client


def _redis_prefix() -> str:
    """Return the Redis key prefix, defaulting to the project name."""
    return CONFIG.valkey.prefix


def _redis_key(scope: str, name: str) -> str:
    """Compose a Redis key using the global prefix, ``scope`` and ``name``.

    Args:
        scope: Namespace for the counter (e.g. ``"daily"``).
        name: Metric or object name.

    Returns:
        str: Combined key.

    """
    prefix = _redis_prefix()
    return f"{prefix}:{scope}:{name}" if prefix else f"{scope}:{name}"


def _redis_meta_key() -> str:
    """Return the key used for storing metadata such as last reset time.

    Returns:
        str: Metadata key name.

    """
    prefix = _redis_prefix()
    return f"{prefix}:daily_last_reset" if prefix else "daily_last_reset"


def add_scheduled_post(scheduled_time: int, file_path: str) -> None:
    """Store or update a post's explicit scheduled timestamp.

    The timestamp is stored both as the score of a sorted set (for range
    queries) and in a hash for quick lookup of an individual post's
    ``scheduled_at`` value.

    Args:
        scheduled_time: Unix timestamp when the post should be published.
        file_path: Path identifier for the media item.

    """
    client = get_redis_client()
    zset_key = _redis_key("scheduled_posts", "schedule")
    hash_key = _redis_key("scheduled_posts", "scheduled_at")
    pipe = client.pipeline()
    pipe.zadd(zset_key, {file_path: scheduled_time})
    pipe.hset(hash_key, file_path, str(scheduled_time))
    pipe.execute()


def get_scheduled_posts(
    min_score: int = 0,
    max_score: int | None = None,
    *,
    offset: int = 0,
    limit: int | None = None,
) -> list[tuple[str, float]]:
    """Retrieve scheduled posts by score (Unix timestamp).

    Args:
        min_score: Minimum score (timestamp) to include.
        max_score: Maximum score (timestamp) to include. ``None`` means no
            upper bound.
        offset: Number of leading results to skip.
        limit: Maximum number of results to return.

    Returns:
        list[tuple[str, float]]: List of ``(file_path, timestamp)`` pairs.

    """
    if offset < 0 or (limit is not None and limit <= 0):
        return []

    client = get_redis_client()
    key = _redis_key("scheduled_posts", "schedule")

    # Use score-based range; default to all (0 .. +inf)
    min_bound = min_score
    max_bound = "+inf" if max_score is None else max_score
    if limit is None and offset == 0:
        result = client.zrangebyscore(key, min_bound, max_bound, withscores=True)
    else:
        num = -1 if limit is None else limit
        result = client.zrangebyscore(
            key,
            min_bound,
            max_bound,
            start=offset,
            num=num,
            withscores=True,
        )
    return cast(list[tuple[str, float]], result)


def get_scheduled_posts_count(min_score: int = 0, max_score: int | None = None) -> int:
    """Return the number of scheduled posts in the given score range."""
    client = get_redis_client()
    key = _redis_key("scheduled_posts", "schedule")
    min_bound = min_score
    max_bound = "+inf" if max_score is None else max_score
    result = client.zcount(key, min_bound, max_bound)
    return cast(int, result)


def remove_scheduled_post(file_path: str) -> None:
    """Remove a post from the schedule.

    Args:
        file_path: Path identifier of the media to remove.

    """
    client = get_redis_client()
    zset_key = _redis_key("scheduled_posts", "schedule")
    hash_key = _redis_key("scheduled_posts", "scheduled_at")
    pipe = client.pipeline()
    pipe.zrem(zset_key, file_path)
    pipe.hdel(hash_key, file_path)
    pipe.execute()


def get_scheduled_time(file_path: str) -> int | None:
    """Return the stored ``scheduled_at`` timestamp for ``file_path``.

    Args:
        file_path: Path of the media item.

    Returns:
        Optional[int]: Unix timestamp or ``None`` if not scheduled.

    """
    client = get_redis_client()
    key = _redis_key("scheduled_posts", "scheduled_at")
    value = cast(str | None, client.hget(key, file_path))
    return int(value) if value is not None else None


async def increment_batch_count(amount: int = 1) -> int:
    """Increment the batch size counter.

    Args:
        amount: How much to increment the counter by.

    Returns:
        int: The new counter value.

    """
    r = get_async_redis_client()
    key = _redis_key("batch", "size")
    return await r.incrby(key, amount)


def _is_eval_unsupported(exc: Exception) -> bool:
    """Return True when a Redis/Valkey test double does not implement EVAL."""
    if isinstance(exc, (AttributeError, NotImplementedError)):
        return True
    message = str(exc).lower()
    return "unknown command" in message and "eval" in message


async def decrement_batch_count(amount: int) -> int:
    """Decrement the batch size counter atomically, clamping at zero.

    Args:
        amount: How much to decrement the counter by.

    Returns:
        int: The updated counter value, clamped at zero.

    """
    r = get_async_redis_client()
    key = _redis_key("batch", "size")
    try:
        result = await r.eval(_DECREMENT_BATCH_SCRIPT, 1, key, str(amount))
        return int(result)
    except (AttributeError, NotImplementedError, ResponseError, Exception) as exc:
        if not _is_eval_unsupported(exc):
            raise

    # Fallback for test doubles (e.g. fakeredis without lupa) using WATCH/MULTI
    while True:
        try:
            async with r.pipeline(transaction=True) as pipe:
                await pipe.watch(key)
                raw = await pipe.get(key)
                current = int(raw) if raw is not None else 0
                new_val = max(0, current - amount)
                pipe.multi()
                pipe.set(key, str(new_val))
                await pipe.execute()
                return new_val
        except WatchError:
            continue
        except Exception as exc:
            if type(exc).__name__ == "WatchError":
                continue
            raise


async def get_batch_count() -> int:
    """Return the current batch size."""
    r = get_async_redis_client()
    key = _redis_key("batch", "size")
    value = await r.get(key)
    return int(value) if value is not None else 0


async def add_trashed_post(path: str, expires_at: int) -> None:
    """Record ``path`` as trashed until ``expires_at`` (UTC timestamp)."""

    r = get_async_redis_client()
    key = _redis_key("trash", "expires")
    await r.zadd(key, {path: expires_at})


async def remove_trashed_post(path: str) -> None:
    """Remove ``path`` from the trashed registry."""

    r = get_async_redis_client()
    key = _redis_key("trash", "expires")
    await r.zrem(key, path)


async def get_expired_trashed_posts(now: int | None = None) -> list[str]:
    """Return trashed paths whose expiration is at or before ``now``."""

    r = get_async_redis_client()
    key = _redis_key("trash", "expires")
    max_score = now if now is not None else int(time.time())
    expired = await r.zrangebyscore(key, 0, max_score)
    return list(expired)


async def get_trashed_posts_count() -> int:
    """Return the number of trashed posts currently tracked."""

    r = get_async_redis_client()
    key = _redis_key("trash", "expires")
    count = await r.zcard(key)
    return int(count) if count is not None else 0


async def add_event_history_entry(
    entry: dict[str, object], *, max_length: int = EVENT_HISTORY_LIMIT
) -> None:
    """Append ``entry`` to the persistent event history list."""

    try:
        client = get_async_redis_client()
        key = _redis_key("events", "history")
        payload = json.dumps(entry, default=str)
        await client.lpush(key, payload)
        await client.ltrim(key, 0, max_length - 1)
    except (ValkeyError, TypeError) as exc:  # pragma: no cover - logging only
        logger.error(f"Failed to store event history entry: {exc}")


async def get_event_history(
    *, offset: int = 0, limit: int = 50
) -> list[dict[str, object]]:
    """Return event history entries ordered from newest to oldest."""

    if limit <= 0 or offset < 0:
        return []

    try:
        client = get_async_redis_client()
        key = _redis_key("events", "history")
        raw_entries = await client.lrange(key, offset, offset + limit - 1)
    except ValkeyError as exc:  # pragma: no cover - logging only
        logger.error(f"Failed to read event history: {exc}")
        return []

    events: list[dict[str, object]] = []
    for raw in raw_entries:
        try:
            parsed = json.loads(raw)
        except (TypeError, json.JSONDecodeError):  # pragma: no cover - defensive
            continue
        if isinstance(parsed, dict):
            events.append(parsed)
    return events


async def get_event_history_count() -> int:
    """Return the number of stored administrative event history entries."""

    try:
        client = get_async_redis_client()
        key = _redis_key("events", "history")
        count = await client.llen(key)
    except ValkeyError as exc:  # pragma: no cover - logging only
        logger.error(f"Failed to count event history entries: {exc}")
        return 0

    return int(count) if count is not None else 0


async def clear_event_history() -> None:
    """Remove all stored event history entries from Valkey."""

    try:
        client = get_async_redis_client()
        key = _redis_key("events", "history")
        await client.delete(key)
    except ValkeyError as exc:  # pragma: no cover - logging only
        logger.error(f"Failed to clear event history: {exc}")
