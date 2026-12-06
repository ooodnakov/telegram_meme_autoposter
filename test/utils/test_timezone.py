import datetime
from zoneinfo import ZoneInfo

import pytest
from telegram_auto_poster.config import CONFIG
from telegram_auto_poster.utils import timezone


def test_now_utc_is_timezone_aware():
    now = timezone.now_utc()
    assert now.tzinfo is timezone.UTC


def test_get_display_tz_honors_config_and_falls_back(monkeypatch):
    monkeypatch.setattr(CONFIG, "timezone", "Europe/Moscow")
    assert timezone.get_display_tz() == ZoneInfo("Europe/Moscow")

    monkeypatch.setattr(CONFIG, "timezone", "UTC")
    assert timezone.get_display_tz() == ZoneInfo("UTC")

    monkeypatch.setattr(CONFIG, "timezone", "Invalid/Zone")
    assert timezone.get_display_tz() == timezone.DISPLAY_TZ

    monkeypatch.setattr(CONFIG, "timezone", "")
    assert timezone.get_display_tz() == timezone.DISPLAY_TZ


def test_to_display_converts_naive(monkeypatch):
    monkeypatch.setattr(CONFIG, "timezone", "Europe/Moscow")
    naive = datetime.datetime(2024, 1, 1, 12, 0)
    converted = timezone.to_display(naive)
    assert converted.tzinfo == ZoneInfo("Europe/Moscow")
    assert converted.hour == 15


def test_format_display_uses_display_tz(monkeypatch):
    monkeypatch.setattr(CONFIG, "timezone", "Europe/Moscow")
    dt = datetime.datetime(2024, 1, 1, 12, 0, tzinfo=datetime.timezone.utc)
    assert timezone.format_display(dt, "%H:%M") == "15:00"


def test_parse_to_utc_timestamp_supports_aware_iso_and_legacy_naive(monkeypatch):
    monkeypatch.setattr(CONFIG, "timezone", "Europe/Moscow")
    expected_utc = int(
        datetime.datetime(2026, 3, 8, 14, 0, tzinfo=datetime.timezone.utc).timestamp()
    )

    assert timezone.parse_to_utc_timestamp("2026-03-08T14:00:00Z") == expected_utc
    assert timezone.parse_to_utc_timestamp("2026-03-08T14:00:00.000Z") == expected_utc
    assert timezone.parse_to_utc_timestamp("2026-03-08T14:00:00+00:00") == expected_utc
    assert timezone.parse_to_utc_timestamp("2026-03-08T17:00:00+03:00") == expected_utc
    # Legacy naive string is interpreted in get_display_tz() (UTC+3 here)
    assert timezone.parse_to_utc_timestamp("2026-03-08 17:00") == expected_utc

    with pytest.raises(ValueError):
        timezone.parse_to_utc_timestamp("")
    with pytest.raises(ValueError):
        timezone.parse_to_utc_timestamp("2026-03-08")
