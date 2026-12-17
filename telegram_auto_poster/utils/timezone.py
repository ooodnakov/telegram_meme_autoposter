"""Timezone helpers for formatting and conversions."""

from __future__ import annotations

import datetime
import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from telegram_auto_poster.config import CONFIG

UTC = datetime.timezone.utc
DISPLAY_TZ = datetime.timezone(datetime.timedelta(hours=3))

DATETIME_FORMAT = "%Y-%m-%d %H:%M"
FLATPICKR_FORMAT = "Y-m-d H:i"


def get_display_tz() -> datetime.tzinfo:
    """Return the configured display timezone, falling back to ``DISPLAY_TZ``."""
    tz_name = getattr(CONFIG, "timezone", None)
    if isinstance(tz_name, str) and tz_name.strip():
        try:
            return ZoneInfo(tz_name.strip())
        except (ZoneInfoNotFoundError, ValueError):
            pass
    return DISPLAY_TZ


def now_utc() -> datetime.datetime:
    """Return current time in UTC with timezone information attached.

    Returns:
        datetime.datetime: Timezone-aware ``datetime`` in UTC.

    """
    return datetime.datetime.now(UTC)


def to_display(dt: datetime.datetime) -> datetime.datetime:
    """Convert a datetime to the configured display timezone.

    Args:
        dt: Source ``datetime`` object. If naive, UTC is assumed.

    Returns:
        datetime.datetime: ``dt`` converted to the display timezone.

    """
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(get_display_tz())


def format_display(dt: datetime.datetime, fmt: str = DATETIME_FORMAT) -> str:
    """Format ``dt`` for human display in the local timezone.

    Args:
        dt: Datetime to format.
        fmt: Format string for :func:`datetime.strftime`.

    Returns:
        str: Formatted date/time string.

    """
    return to_display(dt).strftime(fmt)


def parse_to_utc_timestamp(dt_str: str, fmt: str = DATETIME_FORMAT) -> int:
    """Parse an aware ISO-8601 datetime or naive display-timezone datetime into a UTC timestamp."""
    value = dt_str.strip()
    if not value:
        raise ValueError("Empty datetime string")
    if fmt == DATETIME_FORMAT:
        try:
            parsed = datetime.datetime.fromisoformat(value)
        except ValueError:
            parsed = None
        if parsed is not None and parsed.tzinfo is not None:
            return int(parsed.astimezone(UTC).timestamp())
    dt = datetime.datetime.strptime(value, fmt).replace(tzinfo=get_display_tz())
    return int(dt.astimezone(UTC).timestamp())


_RELATIVE_TOKEN_RE = re.compile(
    r"(\d+)\s*(дней|дн|д|d|часов|часа|час|ч|h|мин|min|м|m)", re.IGNORECASE
)
_TIME_ONLY_RE = re.compile(r"^(\d{1,2}):(\d{2})$")
_DAY_TIME_RE = re.compile(
    r"^(today|сегодня|tomorrow|завтра)\s+(\d{1,2}):(\d{2})$", re.IGNORECASE
)
_SHORT_DATE_TIME_RE = re.compile(
    r"^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?\s+(\d{1,2}):(\d{2})$"
)


def parse_relative_duration_seconds(raw: str) -> int:
    """Parse a positive relative duration like ``+2h``, ``30m``, ``1h30m``, ``2ч`` into seconds."""
    value = raw.strip().lstrip("+").strip()
    if not value:
        raise ValueError("Empty duration string")

    pos = 0
    total_seconds = 0
    for match in _RELATIVE_TOKEN_RE.finditer(value):
        if value[pos : match.start()].strip():
            raise ValueError(f"Invalid duration format: {raw!r}")
        amount = int(match.group(1))
        unit = match.group(2).lower()
        if unit in {"d", "д", "дн", "дней"}:
            total_seconds += amount * 86400
        elif unit in {"h", "ч", "час", "часа", "часов"}:
            total_seconds += amount * 3600
        else:
            total_seconds += amount * 60
        pos = match.end()

    if pos == 0 or value[pos:].strip() or total_seconds <= 0:
        raise ValueError(f"Invalid duration format: {raw!r}")
    return total_seconds


def parse_human_schedule_time(raw: str, *, now: datetime.datetime | None = None) -> int:
    """Parse human-friendly schedule strings into a UTC Unix timestamp.

    Supported formats (interpreted in the configured display timezone):
    - Relative offset: ``+30m``, ``+2h``, ``+1h30m``, ``+1d``, ``+2ч``
    - Time only: ``18:30`` (today if upcoming, otherwise tomorrow)
    - Day + time: ``today 18:30`` / ``сегодня 18:30``, ``tomorrow 10:00`` / ``завтра 10:00``
    - Short date + time: ``DD.MM HH:MM`` or ``DD.MM.YYYY HH:MM``
    - Full datetime: ``YYYY-MM-DD HH:MM`` or ISO-8601
    """
    value = raw.strip()
    if not value:
        raise ValueError("Empty datetime string")

    display_tz = get_display_tz()
    base_utc = now if now is not None else now_utc()
    if base_utc.tzinfo is None:
        base_utc = base_utc.replace(tzinfo=UTC)
    local_now = base_utc.astimezone(display_tz)

    if value.startswith("+"):
        seconds = parse_relative_duration_seconds(value)
        target = base_utc + datetime.timedelta(seconds=seconds)
        return int(target.timestamp())

    time_match = _TIME_ONLY_RE.match(value)
    if time_match:
        hour, minute = int(time_match.group(1)), int(time_match.group(2))
        candidate = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if candidate <= local_now:
            candidate += datetime.timedelta(days=1)
        return int(candidate.astimezone(UTC).timestamp())

    day_match = _DAY_TIME_RE.match(value)
    if day_match:
        keyword = day_match.group(1).lower()
        hour, minute = int(day_match.group(2)), int(day_match.group(3))
        day_offset = 1 if keyword in {"tomorrow", "завтра"} else 0
        candidate = (local_now + datetime.timedelta(days=day_offset)).replace(
            hour=hour, minute=minute, second=0, microsecond=0
        )
        return int(candidate.astimezone(UTC).timestamp())

    short_date_match = _SHORT_DATE_TIME_RE.match(value)
    if short_date_match:
        day = int(short_date_match.group(1))
        month = int(short_date_match.group(2))
        year = (
            int(short_date_match.group(3))
            if short_date_match.group(3)
            else local_now.year
        )
        hour = int(short_date_match.group(4))
        minute = int(short_date_match.group(5))
        candidate = datetime.datetime(year, month, day, hour, minute, tzinfo=display_tz)
        if short_date_match.group(3) is None and candidate <= local_now:
            candidate = datetime.datetime(
                year + 1, month, day, hour, minute, tzinfo=display_tz
            )
        return int(candidate.astimezone(UTC).timestamp())

    return parse_to_utc_timestamp(value)
