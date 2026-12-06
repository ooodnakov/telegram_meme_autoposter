"""Helpers for scheduling posts while respecting quiet hours."""

from __future__ import annotations

import datetime
from collections.abc import Iterable

from telegram_auto_poster.utils.db import get_scheduled_posts
from telegram_auto_poster.utils.timezone import UTC, get_display_tz, now_utc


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


def find_next_available_slot(
    now: datetime.datetime,
    scheduled_posts: Iterable[tuple[str, float]],
    quiet_start: int = 22,
    quiet_end: int = 10,
) -> datetime.datetime:
    """Return the next free posting slot (in UTC) respecting display-timezone quiet hours.

    Args:
        now: Current time (UTC if naive).
        scheduled_posts: Existing posts represented as ``(path, timestamp)``
            tuples.
        quiet_start: Hour when quiet period begins (inclusive, 0..23).
        quiet_end: Hour when quiet period ends (exclusive, 0..23).

    Returns:
        ``datetime`` in UTC of the next slot that is free and outside quiet hours.

    """
    _validate_hour(quiet_start, "quiet_start")
    _validate_hour(quiet_end, "quiet_end")

    current_utc = now.replace(tzinfo=UTC) if now.tzinfo is None else now.astimezone(UTC)
    display_tz = get_display_tz()
    local_now = current_utc.astimezone(display_tz)
    next_slot = (
        (local_now.astimezone(UTC) + datetime.timedelta(hours=1))
        .astimezone(display_tz)
        .replace(minute=0, second=0, microsecond=0)
    )

    occupied_slots = {int(post[1]) for post in scheduled_posts}
    while True:
        if _in_quiet_hours(next_slot.hour, quiet_start, quiet_end):
            next_slot = _advance_past_quiet_hours(
                next_slot, quiet_start, quiet_end, display_tz
            )
            continue

        slot_utc = next_slot.astimezone(UTC)
        if int(slot_utc.timestamp()) in occupied_slots:
            next_slot = (slot_utc + datetime.timedelta(hours=1)).astimezone(display_tz)
            continue

        return slot_utc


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
