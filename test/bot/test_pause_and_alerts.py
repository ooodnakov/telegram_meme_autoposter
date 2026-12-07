"""Tests for schedule pause, low-queue alerts, and periodic maintenance in commands."""

from __future__ import annotations

import datetime
from types import SimpleNamespace

import fakeredis.aioredis
import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot import commands
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.timezone import UTC


@pytest.mark.asyncio
async def test_post_scheduled_media_job_skips_when_paused(mocker: MockerFixture):
    mocker.patch.object(
        commands, "_maybe_run_periodic_maintenance", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands, "is_schedule_paused", return_value=True)
    get_due = mocker.patch.object(commands, "get_due_posts")
    send_media = mocker.patch.object(
        commands, "send_media_to_telegram", new=mocker.AsyncMock()
    )

    context = SimpleNamespace(
        bot=SimpleNamespace(send_message=mocker.AsyncMock()),
        bot_data={"target_channel_ids": ["@ch"], "chat_id": 123},
    )

    await commands.post_scheduled_media_job(context)

    get_due.assert_not_called()
    send_media.assert_not_awaited()


@pytest.mark.asyncio
async def test_post_scheduled_media_job_sends_low_queue_alert_with_cooldown(
    mocker: MockerFixture,
):
    fake_async_redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    mocker.patch.object(
        commands, "get_async_redis_client", return_value=fake_async_redis
    )
    mocker.patch.object(
        commands, "_maybe_run_periodic_maintenance", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands, "is_schedule_paused", return_value=False)
    mocker.patch.object(
        commands, "get_due_posts", return_value=[(f"{SCHEDULED_PATH}/item.jpg", 0)]
    )
    mocker.patch.object(
        commands,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=("/tmp/item.jpg", None)),
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )
    mocker.patch.object(commands, "send_media_to_telegram", new=mocker.AsyncMock())
    mocker.patch.object(commands.storage, "delete_file", new=mocker.AsyncMock())
    mocker.patch.object(commands.db, "remove_scheduled_post")
    mocker.patch.object(commands.db, "get_scheduled_posts_count", return_value=2)
    mocker.patch.object(commands.CONFIG.schedule, "low_queue_alert_enabled", True)
    mocker.patch.object(commands.CONFIG.schedule, "low_queue_threshold", 3)

    bot = SimpleNamespace(send_message=mocker.AsyncMock())
    context = SimpleNamespace(
        bot=bot,
        bot_data={"target_channel_ids": ["@ch"], "chat_id": 999},
    )

    await commands.post_scheduled_media_job(context)
    bot.send_message.assert_awaited_once()
    assert "2 post(s)" in bot.send_message.await_args.kwargs["text"]

    # Second run within 6h cooldown must NOT send a duplicate alert
    bot.send_message.reset_mock()
    await commands.post_scheduled_media_job(context)
    bot.send_message.assert_not_awaited()


@pytest.mark.asyncio
async def test_low_queue_alert_respects_disabled_flag_and_threshold(
    mocker: MockerFixture,
):
    fake_async_redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    mocker.patch.object(
        commands, "get_async_redis_client", return_value=fake_async_redis
    )
    mocker.patch.object(commands.db, "get_scheduled_posts_count", return_value=1)
    bot = SimpleNamespace(send_message=mocker.AsyncMock())
    context = SimpleNamespace(bot=bot, bot_data={"chat_id": 999})

    mocker.patch.object(commands.CONFIG.schedule, "low_queue_alert_enabled", False)
    mocker.patch.object(commands.CONFIG.schedule, "low_queue_threshold", 3)
    assert await commands._maybe_send_low_queue_alert(context) is False
    bot.send_message.assert_not_awaited()

    mocker.patch.object(commands.CONFIG.schedule, "low_queue_alert_enabled", True)
    mocker.patch.object(commands.CONFIG.schedule, "low_queue_threshold", 1)
    assert await commands._maybe_send_low_queue_alert(context) is False
    bot.send_message.assert_not_awaited()


@pytest.mark.asyncio
async def test_periodic_maintenance_purges_trash_and_stale_pending_with_throttle(
    mocker: MockerFixture,
):
    fake_async_redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    mocker.patch.object(
        commands, "get_async_redis_client", return_value=fake_async_redis
    )
    mocker.patch.object(commands, "_LAST_MAINTENANCE_RUN_MONO", None)

    fixed_now = datetime.datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    mocker.patch.object(commands, "now_utc", return_value=fixed_now)
    mocker.patch.object(commands.CONFIG.backlog, "auto_trash_days", 14)

    purge_mock = mocker.patch.object(
        commands, "purge_expired_trash", new=mocker.AsyncMock(return_value=[])
    )
    mocker.patch.object(
        commands.storage,
        "list_files",
        new=mocker.AsyncMock(
            return_value=[
                f"{PHOTOS_PATH}/batch_keep.jpg",
                f"{PHOTOS_PATH}/stale.jpg",
                f"{VIDEOS_PATH}/fresh.mp4",
                f"{SCHEDULED_PATH}/queued.jpg",
            ]
        ),
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata",
        new=mocker.AsyncMock(
            side_effect=[
                {"timestamp": (fixed_now - datetime.timedelta(days=20)).isoformat()},
                {"timestamp": (fixed_now - datetime.timedelta(days=3)).isoformat()},
            ]
        ),
    )
    trash_mock = mocker.patch.object(commands, "move_to_trash", new=mocker.AsyncMock())

    ran_first = await commands._maybe_run_periodic_maintenance()
    assert ran_first is True
    purge_mock.assert_awaited_once()
    trash_mock.assert_awaited_once_with(f"{PHOTOS_PATH}/stale.jpg")
    commands.storage.list_files.assert_awaited_once_with(BUCKET_MAIN)

    # Throttled on second immediate call
    purge_mock.reset_mock()
    trash_mock.reset_mock()
    ran_second = await commands._maybe_run_periodic_maintenance()
    assert ran_second is False
    purge_mock.assert_not_awaited()
    trash_mock.assert_not_awaited()
