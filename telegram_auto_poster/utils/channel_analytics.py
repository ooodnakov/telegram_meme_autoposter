"""Telegram channel analytics caching backed by the running Telethon client."""

from __future__ import annotations

import datetime
import json
from datetime import timedelta
from typing import Any, Sequence

from loguru import logger
from telegram_auto_poster.utils.db import _redis_key, get_async_redis_client
from telegram_auto_poster.utils.timezone import now_utc
from telethon import TelegramClient, functions, types

CHANNEL_ANALYTICS_CACHE_TTL_SECONDS = 24 * 60 * 60
CHANNEL_ANALYTICS_REFRESH_THRESHOLD_SECONDS = 60 * 60
CHANNEL_ANALYTICS_REFRESH_REQUEST_TTL_SECONDS = 10 * 60


def _cache_key() -> str:
    """Return the Valkey key used for cached Telegram analytics."""

    return _redis_key("cache", "telegram_channel_analytics")


def _history_key() -> str:
    """Return the sorted-set key containing all analytics snapshots."""

    return _redis_key("history", "telegram_channel_analytics")


def _refresh_request_key() -> str:
    """Return the Valkey key used to request an analytics refresh."""

    return _redis_key("cache", "telegram_channel_analytics_refresh_request")


def _refresh_completed_key() -> str:
    """Return the Valkey key storing the most recently completed request ID."""

    return _redis_key("cache", "telegram_channel_analytics_refresh_completed")


def _serialize_abs_metric(
    key: str, value: types.StatsAbsValueAndPrev
) -> dict[str, str | float]:
    """Normalize an absolute Telegram stats metric."""

    current = float(value.current)
    previous = float(value.previous)
    delta = current - previous
    delta_pct = (delta / previous * 100) if previous else (100.0 if current else 0.0)
    return {
        "key": key,
        "current": current,
        "previous": previous,
        "delta": delta,
        "delta_pct": delta_pct,
    }


def _serialize_percent_metric(
    key: str, value: types.StatsPercentValue
) -> dict[str, str | float]:
    """Normalize a percent Telegram stats metric."""

    part = float(value.part)
    total = float(value.total)
    percentage = (part / total * 100) if total else 0.0
    return {
        "key": key,
        "part": part,
        "total": total,
        "percentage": percentage,
    }


def _format_graph_x(value: Any) -> tuple[str, str]:
    """Return an ISO value and short label for the graph x-axis."""

    if isinstance(value, (int, float)):
        if value > 10_000_000_000:
            ts = float(value) / 1000
        else:
            ts = float(value)
        dt = datetime.datetime.fromtimestamp(ts, tz=datetime.UTC)
        return dt.isoformat(), dt.strftime("%b %d")
    return str(value), str(value)


def _to_hour_bucket(value: Any) -> int | None:
    """Convert graph x-value into an hour bucket [0..23] when possible."""

    if isinstance(value, (int, float)):
        numeric = float(value)
        if 0 <= numeric <= 23:
            return int(numeric)
        ts = numeric / 1000 if numeric > 10_000_000_000 else numeric
        dt = datetime.datetime.fromtimestamp(ts, tz=datetime.UTC)
        return dt.hour
    return None


def _normalize_top_hours_points(
    points: list[dict[str, Any]], series_keys: Sequence[str]
) -> list[dict[str, Any]]:
    """Return exactly 24 hourly buckets for Telegram ``top_hours`` charts."""

    buckets: list[dict[str, Any]] = []
    for hour in range(24):
        point: dict[str, Any] = {
            "x": str(hour),
            "label": hour,
            "raw_x": hour,
        }
        for series_key in series_keys:
            point[series_key] = 0
        buckets.append(point)

    for point in points:
        hour = _to_hour_bucket(point.get("raw_x"))
        if hour is None or hour < 0 or hour > 23:
            continue
        bucket = buckets[hour]
        for series_key in series_keys:
            value = point.get(series_key)
            if isinstance(value, (int, float)):
                bucket[series_key] += value

    return buckets


async def _resolve_graph(
    client: TelegramClient, graph: types.TypeStatsGraph
) -> types.TypeStatsGraph:
    """Resolve async graph handles into concrete graph payloads."""

    if isinstance(graph, types.StatsGraphAsync):
        return await client(functions.stats.LoadAsyncGraphRequest(token=graph.token))
    return graph


async def _serialize_graph(
    client: TelegramClient,
    graph: types.TypeStatsGraph,
    *,
    key: str,
    title_key: str,
) -> dict[str, object] | None:
    """Convert a Telegram graph into a frontend-friendly structure."""

    resolved = await _resolve_graph(client, graph)
    if isinstance(resolved, types.StatsGraphError):
        return {
            "key": key,
            "title_key": title_key,
            "error": resolved.error,
        }
    if not isinstance(resolved, types.StatsGraph):
        return None

    try:
        payload = json.loads(resolved.json.data)
    except json.JSONDecodeError:
        return None

    columns = payload.get("columns")
    types_map = payload.get("types") or {}
    names = payload.get("names") or {}
    colors = payload.get("colors") or {}
    if not isinstance(columns, list) or not isinstance(types_map, dict):
        return None

    keyed_columns: dict[str, list[Any]] = {}
    for column in columns:
        if not isinstance(column, list) or not column:
            continue
        keyed_columns[str(column[0])] = list(column[1:])

    x_key = next((name for name, kind in types_map.items() if kind == "x"), None)
    if not x_key or x_key not in keyed_columns:
        return None

    x_values = keyed_columns.pop(x_key)
    points: list[dict[str, Any]] = []
    for index, x_value in enumerate(x_values):
        x_iso, x_label = _format_graph_x(x_value)
        point: dict[str, Any] = {
            "x": x_iso,
            "label": x_label,
            "raw_x": x_value,
        }
        for series_key, values in keyed_columns.items():
            point[series_key] = values[index] if index < len(values) else None
        points.append(point)

    series = [
        {
            "key": series_key,
            "label": names.get(series_key, series_key),
            "color": colors.get(series_key),
            "type": types_map.get(series_key, "line"),
        }
        for series_key in keyed_columns
    ]
    if key == "top_hours":
        points = _normalize_top_hours_points(points, list(keyed_columns))

    if not series or not points:
        return None

    return {
        "key": key,
        "title_key": title_key,
        "points": points,
        "series": series,
        "stacked": bool(payload.get("stacked")),
        "percentage": bool(payload.get("percentage")),
    }


def _message_link(username: str | None, msg_id: int) -> str | None:
    """Return a shareable Telegram link for ``msg_id`` when possible."""

    if not username:
        return None
    return f"https://t.me/{username}/{msg_id}"


async def _serialize_broadcast_stats(
    client: TelegramClient,
    raw_channel: str,
    entity: object,
    stats: types.stats.BroadcastStats,
) -> dict[str, object]:
    """Serialize broadcast channel stats."""

    graphs: list[dict[str, object]] = []
    for key, title_key, graph in (
        ("followers", "followersGraph", stats.followers_graph),
        ("interactions", "interactionsGraph", stats.interactions_graph),
        ("top_hours", "topHoursGraph", stats.top_hours_graph),
        ("views_by_source", "viewsBySourceGraph", stats.views_by_source_graph),
    ):
        parsed = await _serialize_graph(client, graph, key=key, title_key=title_key)
        if parsed:
            graphs.append(parsed)

    username = getattr(entity, "username", None)
    recent_posts = []
    for post in stats.recent_posts_interactions[:5]:
        if isinstance(post, types.PostInteractionCountersMessage):
            recent_posts.append(
                {
                    "message_id": post.msg_id,
                    "views": post.views,
                    "forwards": post.forwards,
                    "reactions": post.reactions,
                    "link": _message_link(username, post.msg_id),
                }
            )

    return {
        "peer": raw_channel,
        "id": getattr(entity, "id", None),
        "title": getattr(entity, "title", None) or username or raw_channel,
        "username": username,
        "kind": "broadcast",
        "period": {
            "start": stats.period.min_date.isoformat()
            if stats.period.min_date
            else None,
            "end": stats.period.max_date.isoformat() if stats.period.max_date else None,
        },
        "summary_metrics": [
            _serialize_abs_metric("followers", stats.followers),
            _serialize_abs_metric("viewsPerPost", stats.views_per_post),
            _serialize_abs_metric("sharesPerPost", stats.shares_per_post),
            _serialize_abs_metric("reactionsPerPost", stats.reactions_per_post),
        ],
        "ratio_metrics": [
            _serialize_percent_metric(
                "enabledNotifications", stats.enabled_notifications
            )
        ],
        "graphs": graphs,
        "recent_posts": recent_posts,
    }


async def _serialize_megagroup_stats(
    client: TelegramClient,
    raw_channel: str,
    entity: object,
    stats: types.stats.MegagroupStats,
) -> dict[str, object]:
    """Serialize megagroup stats."""

    graphs: list[dict[str, object]] = []
    for key, title_key, graph in (
        ("members", "membersGraph", stats.members_graph),
        ("messages", "messagesGraph", stats.messages_graph),
        ("top_hours", "topHoursGraph", stats.top_hours_graph),
        ("weekdays", "weekdaysGraph", stats.weekdays_graph),
    ):
        parsed = await _serialize_graph(client, graph, key=key, title_key=title_key)
        if parsed:
            graphs.append(parsed)

    return {
        "peer": raw_channel,
        "id": getattr(entity, "id", None),
        "title": getattr(entity, "title", None)
        or getattr(entity, "username", None)
        or raw_channel,
        "username": getattr(entity, "username", None),
        "kind": "megagroup",
        "period": {
            "start": stats.period.min_date.isoformat()
            if stats.period.min_date
            else None,
            "end": stats.period.max_date.isoformat() if stats.period.max_date else None,
        },
        "summary_metrics": [
            _serialize_abs_metric("members", stats.members),
            _serialize_abs_metric("messages", stats.messages),
            _serialize_abs_metric("viewers", stats.viewers),
            _serialize_abs_metric("posters", stats.posters),
        ],
        "ratio_metrics": [],
        "graphs": graphs,
        "recent_posts": [],
    }


async def _fetch_channel_payload(
    client: TelegramClient,
    channel: str,
) -> dict[str, object]:
    """Fetch and serialize Telegram stats for one channel."""

    entity = await client.get_entity(channel)
    if isinstance(entity, list):
        entity = entity[0]
    stats = await client.get_stats(entity)
    if isinstance(stats, types.stats.BroadcastStats):
        return await _serialize_broadcast_stats(client, channel, entity, stats)
    if isinstance(stats, types.stats.MegagroupStats):
        return await _serialize_megagroup_stats(client, channel, entity, stats)
    return {
        "peer": channel,
        "id": getattr(entity, "id", None),
        "title": getattr(entity, "title", None)
        or getattr(entity, "username", None)
        or channel,
        "username": getattr(entity, "username", None),
        "kind": "unknown",
        "error": f"Unsupported stats payload: {type(stats).__name__}",
        "summary_metrics": [],
        "ratio_metrics": [],
        "graphs": [],
        "recent_posts": [],
    }


async def get_cached_channel_analytics() -> dict[str, object] | None:
    """Return cached Telegram channel analytics from Valkey."""

    client = get_async_redis_client()
    raw = await client.get(_cache_key())
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


async def get_channel_analytics_history(
    *, offset: int = 0, limit: int | None = 100
) -> list[dict[str, object]]:
    """Return stored analytics snapshots, newest first.

    History entries intentionally have no TTL: Valkey persistence therefore keeps
    the complete series across application restarts. ``limit=None`` is intended
    for data exports and returns every recorded snapshot.
    """

    if offset < 0 or (limit is not None and limit <= 0):
        return []

    client = get_async_redis_client()
    end = -1 if limit is None else offset + limit - 1
    rows = await client.zrevrange(_history_key(), offset, end)
    snapshots: list[dict[str, object]] = []
    for raw in rows:
        try:
            parsed = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            continue
        if isinstance(parsed, dict):
            snapshots.append(parsed)
    return snapshots


async def get_channel_analytics_history_count() -> int:
    """Return the number of permanently stored analytics snapshots."""

    client = get_async_redis_client()
    return int(await client.zcard(_history_key()))


async def request_channel_analytics_refresh() -> str:
    """Request that the Telethon client force-refresh cached analytics."""

    request_id = now_utc().isoformat()
    client = get_async_redis_client()
    await client.setex(
        _refresh_request_key(),
        CHANNEL_ANALYTICS_REFRESH_REQUEST_TTL_SECONDS,
        request_id,
    )
    return request_id


async def get_requested_channel_analytics_refresh() -> str | None:
    """Return the pending analytics refresh request ID, if any."""

    client = get_async_redis_client()
    raw = await client.get(_refresh_request_key())
    return raw if isinstance(raw, str) and raw else None


_COMPLETE_REFRESH_SCRIPT = """
redis.call('SET', KEYS[1], ARGV[1])
if redis.call('GET', KEYS[2]) == ARGV[1] then
    redis.call('DEL', KEYS[2])
end
return 1
"""


def _is_eval_unsupported(exc: Exception) -> bool:
    if isinstance(exc, (AttributeError, NotImplementedError)):
        return True
    message = str(exc).lower()
    return "unknown command" in message and "eval" in message


async def mark_channel_analytics_refresh_completed(request_id: str) -> None:
    """Mark one analytics refresh request as completed without clobbering newer requests."""

    client = get_async_redis_client()
    completed_key = _refresh_completed_key()
    request_key = _refresh_request_key()
    try:
        await client.eval(
            _COMPLETE_REFRESH_SCRIPT, 2, completed_key, request_key, request_id
        )
        return
    except Exception as exc:
        if not _is_eval_unsupported(exc):
            raise

    while True:
        try:
            async with client.pipeline(transaction=True) as pipe:
                await pipe.watch(request_key)
                current_req = await pipe.get(request_key)
                pipe.multi()
                pipe.set(completed_key, request_id)
                if current_req == request_id:
                    pipe.delete(request_key)
                await pipe.execute()
                return
        except Exception as exc:
            if type(exc).__name__ == "WatchError":
                continue
            raise


async def get_completed_channel_analytics_refresh() -> str | None:
    """Return the most recently completed analytics refresh request ID."""

    client = get_async_redis_client()
    raw = await client.get(_refresh_completed_key())
    return raw if isinstance(raw, str) and raw else None


async def refresh_channel_analytics_cache(
    client: TelegramClient,
    channels: Sequence[str],
    *,
    force: bool = False,
    max_age_seconds: int = CHANNEL_ANALYTICS_REFRESH_THRESHOLD_SECONDS,
) -> dict[str, object] | None:
    """Refresh the cached Telegram channel analytics when stale."""

    cache = get_async_redis_client()
    key = _cache_key()
    cached = await get_cached_channel_analytics()
    if not force and cached:
        try:
            fetched_at = datetime.datetime.fromisoformat(str(cached["fetched_at"]))
            age = (now_utc() - fetched_at).total_seconds()
        except (KeyError, TypeError, ValueError):
            age = max_age_seconds
        if age < max_age_seconds:
            return cached

    if not channels:
        return cached

    fetched_at = now_utc()
    channel_payloads: list[dict[str, object]] = []
    for channel in channels:
        try:
            channel_payloads.append(await _fetch_channel_payload(client, channel))
        except Exception as exc:  # pragma: no cover - network dependent
            logger.warning(f"Failed to fetch Telegram analytics for {channel}: {exc}")
            channel_payloads.append(
                {
                    "peer": channel,
                    "title": channel,
                    "kind": "unknown",
                    "error": str(exc),
                    "summary_metrics": [],
                    "ratio_metrics": [],
                    "graphs": [],
                    "recent_posts": [],
                }
            )

    payload = {
        "fetched_at": fetched_at.isoformat(),
        "expires_at": (
            fetched_at + timedelta(seconds=CHANNEL_ANALYTICS_CACHE_TTL_SECONDS)
        ).isoformat(),
        "channels": channel_payloads,
    }
    if channel_payloads and all(bool(item.get("error")) for item in channel_payloads):
        logger.warning(
            "All channel analytics fetches failed; skipping cache overwrite and history archival"
        )
        return cached if cached is not None else payload

    serialized = json.dumps(payload, default=str)
    pipe = cache.pipeline()
    pipe.setex(key, CHANNEL_ANALYTICS_CACHE_TTL_SECONDS, serialized)
    # The member contains ``fetched_at``, making independently fetched snapshots
    # unique while the score keeps chronological queries inexpensive.
    pipe.zadd(_history_key(), {serialized: fetched_at.timestamp()})
    await pipe.execute()
    return payload
