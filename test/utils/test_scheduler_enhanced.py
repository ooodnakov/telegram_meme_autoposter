"""Unit tests for enhanced scheduler slots, Valkey pause state, and queue reordering."""

from __future__ import annotations

import datetime
import time

import fakeredis
import pytest
from telegram_auto_poster.utils.db import (
    add_scheduled_post,
    get_scheduled_posts,
    get_scheduled_time,
)
from telegram_auto_poster.utils.scheduler import (
    SCHEDULE_PAUSE_KEY,
    find_next_available_slot,
    get_schedule_pause_state,
    is_schedule_paused,
    reorder_scheduled_posts,
    schedule_pause_key,
    set_schedule_pause,
)


@pytest.fixture
def persistent_fake_redis(mocker) -> fakeredis.FakeRedis:
    """Provide a single FakeRedis instance without per-call flushdb resets."""
    fake = fakeredis.FakeRedis(decode_responses=True)
    mocker.patch("telegram_auto_poster.utils.db.get_redis_client", return_value=fake)
    mocker.patch(
        "telegram_auto_poster.utils.scheduler.get_redis_client", return_value=fake
    )
    return fake


def test_find_next_available_slot_custom_interval() -> None:
    now = datetime.datetime(2024, 1, 1, 10, 12, tzinfo=datetime.timezone.utc)
    occupied = [
        (
            "a.jpg",
            datetime.datetime(
                2024, 1, 1, 10, 30, tzinfo=datetime.timezone.utc
            ).timestamp(),
        ),
    ]
    slot = find_next_available_slot(
        now,
        occupied,
        quiet_start=22,
        quiet_end=10,
        interval_minutes=30,
    )
    assert slot == datetime.datetime(2024, 1, 1, 11, 0, tzinfo=datetime.timezone.utc)


def test_find_next_available_slot_jitter_stays_valid(monkeypatch) -> None:
    now = datetime.datetime(2024, 1, 1, 9, 45, tzinfo=datetime.timezone.utc)
    # First random draw would land in quiet hours (09:50), second draw lands at 10:05.
    draws = iter([-600, 300])
    monkeypatch.setattr(
        "telegram_auto_poster.utils.scheduler.random.randint",
        lambda _a, _b: next(draws),
    )

    slot = find_next_available_slot(
        now,
        [],
        quiet_start=22,
        quiet_end=10,
        interval_minutes=60,
        jitter_minutes=10,
    )
    assert slot == datetime.datetime(2024, 1, 1, 10, 5, tzinfo=datetime.timezone.utc)


def test_find_next_available_slot_validates_interval_and_jitter() -> None:
    now = datetime.datetime(2024, 1, 1, 12, 0, tzinfo=datetime.timezone.utc)
    with pytest.raises(ValueError):
        find_next_available_slot(now, [], interval_minutes=0)
    with pytest.raises(ValueError):
        find_next_available_slot(now, [], jitter_minutes=-1)


def test_schedule_pause_state_lifecycle(persistent_fake_redis) -> None:
    assert SCHEDULE_PAUSE_KEY == schedule_pause_key()
    assert get_schedule_pause_state() == {
        "paused": False,
        "paused_until": None,
        "indefinite": False,
    }
    assert is_schedule_paused() is False

    future_ts = int(time.time()) + 3600
    state = set_schedule_pause(paused=True, until_ts=future_ts)
    assert state == {"paused": True, "paused_until": future_ts, "indefinite": False}
    assert is_schedule_paused() is True

    # Auto-clears once expired
    assert is_schedule_paused(now_ts=future_ts + 1) is False
    assert get_schedule_pause_state() == {
        "paused": False,
        "paused_until": None,
        "indefinite": False,
    }

    # Indefinite pause
    indef = set_schedule_pause(paused=True, until_ts=-1)
    assert indef == {"paused": True, "paused_until": None, "indefinite": True}
    assert is_schedule_paused(now_ts=future_ts + 999999) is True

    # Resume
    resumed = set_schedule_pause(paused=False)
    assert resumed == {"paused": False, "paused_until": None, "indefinite": False}
    assert is_schedule_paused() is False


def test_reorder_scheduled_posts_preserves_timestamps_atomically(
    persistent_fake_redis,
) -> None:
    add_scheduled_post(1000, "scheduled/first.jpg")
    add_scheduled_post(2000, "scheduled/second.jpg")
    add_scheduled_post(3000, "scheduled/third.jpg")

    reordered = reorder_scheduled_posts(
        [
            "scheduled/third.jpg",
            "scheduled/unknown.jpg",
            "scheduled/first.jpg",
            "scheduled/third.jpg",
        ]
    )
    assert reordered == [
        ("scheduled/third.jpg", 1000),
        ("scheduled/first.jpg", 2000),
        ("scheduled/second.jpg", 3000),
    ]
    assert [(p, int(ts)) for p, ts in get_scheduled_posts()] == reordered
    assert get_scheduled_time("scheduled/third.jpg") == 1000
    assert get_scheduled_time("scheduled/first.jpg") == 2000
    assert get_scheduled_time("scheduled/second.jpg") == 3000
