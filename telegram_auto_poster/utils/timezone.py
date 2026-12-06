"""Timezone helpers for formatting and conversions."""

from __future__ import annotations

import datetime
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
