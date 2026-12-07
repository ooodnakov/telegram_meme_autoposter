"""Helpers for scheduling posts, quiet hours, pause state, and queue ordering."""

from __future__ import annotations

import datetime
import random
from collections.abc import Iterable, Sequence
from typing import Any

from loguru import logger
from telegram_auto_poster.utils.db import (
    _redis_key,
    get_redis_client,
    get_scheduled_posts,
)
from telegram_auto_poster.utils.timezone import UTC, get_display_tz, now_utc

SCHEDULE_PAUSE_KEY = _redis_key("schedule", "paused_until")


def schedule_pause_key() -> str:
    """Return the Valkey key storing the auto-posting pause expiration timestamp."""
    return _redis_key("schedule", "paused_until")


def _validate_hour(value: int, name: str) -> None:
    """Raise ``ValueError`` if ``value`` is not an integer hour in 0..23."""
    if isinstance(value, bool) or not isinstance(value, int) or not (0 <= value <= 23):
        raise ValueError(f"{name} must be an integer between 0 and 23, got {value!r}")


def _in_quiet_hours(hour: int, quiet_start: int, quiet_end: int) -> bool:
    """Return ``True`` if ``hour`` falls within quiet hours.

    When ``quiet_start == quiet_end``, quiet hours are treated as disabled.
    """
    _validate_hour(hour, "hour")
    _validate_hour(quiet_start, "quiet_start")
    _validate_hour(quiet_end, "quiet_end")
    if quiet_start == quiet_end:
        return False
    if quiet_start < quiet_end:
        return quiet_start <= hour < quiet_end
    return hour >= quiet_start or hour < quiet_end


def _advance_past_quiet_hours(
    slot: datetime.datetime,
    quiet_start: int,
    quiet_end: int,
    display_tz: datetime.tzinfo,
) -> datetime.datetime:
    """Advance ``slot`` (in ``display_tz``) to the end of quiet hours if needed."""
    if not _in_quiet_hours(slot.hour, quiet_start, quiet_end):
        return slot
    if quiet_start < quiet_end or slot.hour < quiet_end:
        advanced = slot.replace(hour=quiet_end, minute=0, second=0, microsecond=0)
    else:
        advanced = (slot + datetime.timedelta(days=1)).replace(
            hour=quiet_end, minute=0, second=0, microsecond=0
        )
    return advanced.astimezone(UTC).astimezone(display_tz)


def _validate_positive_int(value: int, name: str, *, minimum: int) -> None:
    """Raise ``ValueError`` if ``value`` is not an integer >= ``minimum``."""
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise ValueError(f"{name} must be an integer >= {minimum}, got {value!r}")


def _collides_with_occupied(
    candidate_ts: int,
    occupied_slots: Iterable[int],
    min_gap_seconds: int,
) -> bool:
    """Return ``True`` if ``candidate_ts`` falls within ``min_gap_seconds`` of any slot."""
    return any(abs(candidate_ts - occ) < min_gap_seconds for occ in occupied_slots)


def find_next_available_slot(
    now: datetime.datetime,
    scheduled_posts: Iterable[tuple[str, float]],
    quiet_start: int = 22,
    quiet_end: int = 10,
    *,
    interval_minutes: int = 60,
    jitter_minutes: int = 0,
) -> datetime.datetime:
    """Return the next free posting slot (in UTC) respecting display-timezone quiet hours.

    Args:
        now: Current time (UTC if naive).
        scheduled_posts: Existing posts represented as ``(path, timestamp)``
            tuples.
        quiet_start: Hour when quiet period begins (inclusive, 0..23).
        quiet_end: Hour when quiet period ends (exclusive, 0..23).
        interval_minutes: Spacing between consecutive posting slots in minutes.
        jitter_minutes: Optional random +/- offset in minutes applied to the
            selected slot while staying after ``now``, outside quiet hours,
            and clear of occupied slots.

    Returns:
        ``datetime`` in UTC of the next slot that is free and outside quiet hours.

    """
    _validate_hour(quiet_start, "quiet_start")
    _validate_hour(quiet_end, "quiet_end")
    _validate_positive_int(interval_minutes, "interval_minutes", minimum=1)
    _validate_positive_int(jitter_minutes, "jitter_minutes", minimum=0)

    current_utc = now.replace(tzinfo=UTC) if now.tzinfo is None else now.astimezone(UTC)
    display_tz = get_display_tz()
    local_now = current_utc.astimezone(display_tz)

    if interval_minutes == 60:
        next_slot = (
            (local_now.astimezone(UTC) + datetime.timedelta(hours=1))
            .astimezone(display_tz)
            .replace(minute=0, second=0, microsecond=0)
        )
    else:
        total_minutes = local_now.hour * 60 + local_now.minute
        next_minutes = ((total_minutes // interval_minutes) + 1) * interval_minutes
        delta_minutes = next_minutes - total_minutes
        next_slot = (
            (current_utc + datetime.timedelta(minutes=delta_minutes))
            .astimezone(display_tz)
            .replace(second=0, microsecond=0)
        )

    occupied_slots = sorted({int(post[1]) for post in scheduled_posts})
    min_gap_seconds = max(
        1,
        (interval_minutes - min(jitter_minutes, interval_minutes // 2)) * 60,
    )
    while True:
        if _in_quiet_hours(next_slot.hour, quiet_start, quiet_end):
            next_slot = _advance_past_quiet_hours(
                next_slot, quiet_start, quiet_end, display_tz
            )
            continue

        slot_utc = next_slot.astimezone(UTC)
        if _collides_with_occupied(
            int(slot_utc.timestamp()), occupied_slots, min_gap_seconds
        ):
            next_slot = (
                slot_utc + datetime.timedelta(minutes=interval_minutes)
            ).astimezone(display_tz)
            continue

        if jitter_minutes == 0:
            return slot_utc

        max_jitter_seconds = jitter_minutes * 60
        for _ in range(16):
            offset_seconds = random.randint(-max_jitter_seconds, max_jitter_seconds)
            candidate_utc = slot_utc + datetime.timedelta(seconds=offset_seconds)
            if candidate_utc <= current_utc:
                continue
            candidate_local = candidate_utc.astimezone(display_tz)
            if _in_quiet_hours(candidate_local.hour, quiet_start, quiet_end):
                continue
            if _collides_with_occupied(
                int(candidate_utc.timestamp()), occupied_slots, min_gap_seconds
            ):
                continue
            return candidate_utc

        return slot_utc


def get_schedule_pause_state(*, now_ts: float | None = None) -> dict[str, Any]:
    """Return the current Valkey-backed auto-posting pause state.

    Expired finite ``paused_until`` timestamps are automatically cleared.
    """
    client = get_redis_client()
    key = schedule_pause_key()
    try:
        raw = client.get(key)
    except Exception as exc:
        logger.error(f"Failed to read schedule pause state: {exc}")
        return {"paused": False, "paused_until": None, "indefinite": False}

    if raw is None or raw == "":
        return {"paused": False, "paused_until": None, "indefinite": False}

    try:
        paused_until = int(raw)
    except (TypeError, ValueError):
        try:
            client.delete(key)
        except Exception:
            pass
        return {"paused": False, "paused_until": None, "indefinite": False}

    if paused_until == -1:
        return {"paused": True, "paused_until": None, "indefinite": True}

    current = int(now_ts if now_ts is not None else now_utc().timestamp())
    if paused_until <= current:
        try:
            client.delete(key)
        except Exception as exc:
            logger.warning(f"Failed to clear expired schedule pause key: {exc}")
        return {"paused": False, "paused_until": None, "indefinite": False}

    return {"paused": True, "paused_until": paused_until, "indefinite": False}


def set_schedule_pause(*, paused: bool, until_ts: int | None = None) -> dict[str, Any]:
    """Set or clear the Valkey-backed auto-posting pause state.

    Supports resuming (``paused=False``), indefinite pause (``until_ts=-1`` or
    ``until_ts=None`` when ``paused=True``), or pausing until a Unix timestamp.
    """
    client = get_redis_client()
    key = schedule_pause_key()
    if not paused:
        client.delete(key)
        return {"paused": False, "paused_until": None, "indefinite": False}

    if until_ts is None or int(until_ts) == -1:
        client.set(key, "-1")
        return {"paused": True, "paused_until": None, "indefinite": True}

    target_ts = int(until_ts)
    current = int(now_utc().timestamp())
    if target_ts <= current:
        client.delete(key)
        return {"paused": False, "paused_until": None, "indefinite": False}

    client.set(key, str(target_ts))
    return {"paused": True, "paused_until": target_ts, "indefinite": False}


def is_schedule_paused(now_ts: float | None = None) -> bool:
    """Return ``True`` when auto-posting is currently paused."""
    return bool(get_schedule_pause_state(now_ts=now_ts)["paused"])


def reorder_scheduled_posts(ordered_paths: Sequence[str]) -> list[tuple[str, int]]:
    """Reassign existing scheduled timestamps in ``ordered_paths`` order atomically.

    Preserves the sorted multiset of existing timestamps and updates both the
    schedule sorted set and ``scheduled_at`` hash in a single Valkey pipeline.
    """
    existing = get_scheduled_posts()
    if not existing or not ordered_paths:
        return []

    existing_map = {path: int(ts) for path, ts in existing}
    valid_ordered: list[str] = []
    seen: set[str] = set()
    for path in ordered_paths:
        if path in existing_map and path not in seen:
            seen.add(path)
            valid_ordered.append(path)

    if not valid_ordered:
        return []

    remaining = [path for path, _ in existing if path not in seen]
    final_order = valid_ordered + remaining
    sorted_timestamps = sorted(int(ts) for _, ts in existing)
    assignments = list(zip(final_order, sorted_timestamps))

    client = get_redis_client()
    zset_key = _redis_key("scheduled_posts", "schedule")
    hash_key = _redis_key("scheduled_posts", "scheduled_at")
    pipe = client.pipeline()
    pipe.zadd(zset_key, dict(assignments))
    pipe.hset(hash_key, mapping={path: str(ts) for path, ts in assignments})
    pipe.execute()
    return assignments


def get_due_posts(now: datetime.datetime | None = None) -> list[tuple[str, float]]:
    """Return scheduled posts that are due for publishing.

    Args:
        now: Time to evaluate against. Defaults to current UTC time.

    Returns:
        List of ``(file_path, timestamp)`` pairs that are due.

    """
    current = now or now_utc()
    ts = int(current.timestamp())
    return get_scheduled_posts(max_score=ts)
