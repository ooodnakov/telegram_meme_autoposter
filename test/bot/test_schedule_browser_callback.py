from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot.callbacks import schedule_browser_callback


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "data,expected_path,expected_idx",
    [
        ("/sch_prev:0", "p3", 2),
        ("/sch_next:2", "p1", 0),
    ],
)
async def test_schedule_browser_navigation_wraps(
    mocker: MockerFixture, data, expected_path, expected_idx
):
    scheduled = [("p1", 0), ("p2", 0), ("p3", 0)]
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=scheduled,
    )
    preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_schedule_preview",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=1, delete=mocker.AsyncMock(), edit_text=mocker.AsyncMock()
    )
    query = SimpleNamespace(
        data=data,
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await schedule_browser_callback(update, context)

    preview.assert_awaited_once_with(
        context.bot,
        1,
        expected_path,
        expected_idx,
        None,
        False,
        total=3,
        scheduled_ts=0,
        edit_message=message,
    )


@pytest.mark.asyncio
async def test_schedule_browser_unschedule_removes_and_shows_next(
    mocker: MockerFixture,
):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        side_effect=[[("p1", 0), ("p2", 0), ("p3", 0)], [("p1", 0), ("p3", 0)]],
    )
    remove = mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    exists = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    delete = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_schedule_preview",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=1, delete=mocker.AsyncMock(), edit_text=mocker.AsyncMock()
    )
    query = SimpleNamespace(
        data="/sch_unschedule:1",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await schedule_browser_callback(update, context)

    remove.assert_called_once_with("p2")
    exists.assert_awaited_once()
    delete.assert_awaited_once()
    preview.assert_awaited_once_with(
        context.bot,
        1,
        "p3",
        1,
        None,
        False,
        total=2,
        scheduled_ts=0,
        edit_message=message,
    )


@pytest.mark.asyncio
async def test_schedule_browser_push_sends_and_shows_next(mocker: MockerFixture):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        side_effect=[[("p2.mp4", 0), ("p1.mp4", 0)], [("p1.mp4", 0)]],
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_schedule_preview",
        new=mocker.AsyncMock(),
    )
    download = mocker.patch(
        "telegram_auto_poster.bot.callbacks.download_from_minio",
        new=mocker.AsyncMock(return_value=("/tmp/t.mp4", None)),
    )
    send_media = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_media_to_telegram",
        new=mocker.AsyncMock(),
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.cleanup_temp_file")

    message = SimpleNamespace(
        chat_id=1, delete=mocker.AsyncMock(), edit_text=mocker.AsyncMock()
    )
    query = SimpleNamespace(
        data="/sch_push:0",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"admin_ids": [1], "target_channel_ids": [99]}
    )

    await schedule_browser_callback(update, context)

    download.assert_awaited_once()
    send_media.assert_awaited_once_with(
        context.bot, [99], "/tmp/t.mp4", caption=None, supports_streaming=True
    )
    preview.assert_awaited_once_with(
        context.bot,
        1,
        "p1.mp4",
        0,
        [99],
        False,
        total=1,
        scheduled_ts=0,
        edit_message=message,
    )


@pytest.mark.asyncio
async def test_schedule_browser_push_classifies_scheduled_photo_as_photo(
    mocker: MockerFixture,
):
    """BOT-19: scheduled/pic.jpg must be recorded in stats as 'photo', not 'video'."""
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        side_effect=[[("scheduled/pic.jpg", 100)], []],
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_time", return_value=100
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.download_from_minio",
        new=mocker.AsyncMock(return_value=("/tmp/pic.jpg", None)),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_media_to_telegram",
        new=mocker.AsyncMock(),
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.cleanup_temp_file")
    record_approved = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_approved",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_post_published",
        new=mocker.AsyncMock(),
    )

    message = SimpleNamespace(
        chat_id=1,
        photo=[object()],
        caption="scheduled/pic.jpg",
        delete=mocker.AsyncMock(),
        edit_caption=mocker.AsyncMock(),
        edit_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data="/sch_push:0",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"admin_ids": [1], "target_channel_ids": [99]}
    )

    await schedule_browser_callback(update, context)

    record_approved.assert_awaited_once_with("photo", filename="pic.jpg", source=None)
    # BOT-4: Media preview edits caption, never edit_text
    message.edit_caption.assert_awaited_once_with("No posts scheduled.")
    message.edit_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_schedule_browser_push_empty_target_channels_preserves_post(
    mocker: MockerFixture,
):
    """BOT-5: Missing target_channel_ids must NOT delete or unschedule the post."""
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/a.jpg", 0)],
    )
    remove = mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    delete = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=1,
        caption="scheduled/a.jpg",
        reply_text=mocker.AsyncMock(),
        edit_caption=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data="/sch_push:0",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"admin_ids": [1], "target_channel_ids": []}
    )

    await schedule_browser_callback(update, context)

    message.reply_text.assert_awaited_once_with("Target channel ID not set!")
    remove.assert_not_called()
    delete.assert_not_awaited()


@pytest.mark.asyncio
async def test_schedule_browser_guards_negative_index_and_concurrent_shift(
    mocker: MockerFixture,
):
    """BOT-20: Negative index and concurrent caption mismatch never target the wrong post."""
    # Negative index rejected
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/a.jpg", 0)],
    )
    remove = mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    message = SimpleNamespace(
        chat_id=1,
        photo=[object()],
        caption=None,
        edit_caption=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data="/sch_unschedule:-1",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await schedule_browser_callback(update, context)
    remove.assert_not_called()
    message.edit_caption.assert_awaited_once_with("No posts scheduled.")

    # Concurrent removal of displayed caption item must not remove another item at idx=0
    message2 = SimpleNamespace(
        chat_id=1,
        photo=[object()],
        caption="scheduled/already_removed.jpg",
        edit_caption=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query2 = SimpleNamespace(
        data="/sch_unschedule:0",
        message=message2,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    await schedule_browser_callback(
        SimpleNamespace(callback_query=query2, effective_user=SimpleNamespace(id=1)),
        context,
    )
    remove.assert_not_called()
    message2.edit_caption.assert_awaited_once_with("No posts scheduled.")


@pytest.mark.asyncio
async def test_schedule_browser_unschedule_last_shows_none(mocker: MockerFixture):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        side_effect=[[("p1", 0)], []],
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_schedule_preview",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=1, delete=mocker.AsyncMock(), edit_text=mocker.AsyncMock()
    )
    query = SimpleNamespace(
        data="/sch_unschedule:0",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await schedule_browser_callback(update, context)

    message.edit_text.assert_awaited_once_with("No posts scheduled.")
    assert preview.await_count == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "data",
    ["/sch_prev:abc", "/sch_unschedule:abc", "/sch_push:abc"],
)
async def test_schedule_browser_invalid_index(mocker: MockerFixture, data):
    message = SimpleNamespace(
        reply_text=mocker.AsyncMock(),
        edit_text=mocker.AsyncMock(),
        delete=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data=data,
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await schedule_browser_callback(update, context)

    message.reply_text.assert_awaited_once_with("Invalid request")
