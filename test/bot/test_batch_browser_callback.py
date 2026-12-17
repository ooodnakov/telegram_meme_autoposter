from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot import callbacks
from telegram_auto_poster.bot.callbacks import batch_browser_callback


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "data,expected_path,expected_idx",
    [
        ("/batch_prev:0", "p3", 2),
        ("/batch_next:2", "p1", 0),
    ],
)
async def test_batch_browser_navigation_wraps(
    mocker: MockerFixture, data, expected_path, expected_idx
):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.list_batch_files",
        new=mocker.AsyncMock(return_value=["p1", "p2", "p3"]),
    )
    preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_batch_preview",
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

    await batch_browser_callback(update, context)

    preview.assert_awaited_once_with(
        context.bot,
        1,
        expected_path,
        expected_idx,
        None,
        False,
        total=3,
        edit_message=message,
    )


@pytest.mark.asyncio
async def test_batch_browser_remove_shows_next(mocker: MockerFixture):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.list_batch_files",
        side_effect=[["p1", "p2", "p3"], ["p1", "p3"]],
    )
    delete = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    dec = mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.decrement_batch_count",
        new=mocker.AsyncMock(),
    )
    preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_batch_preview",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=1, delete=mocker.AsyncMock(), edit_text=mocker.AsyncMock()
    )
    query = SimpleNamespace(
        data="/batch_remove:1",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await batch_browser_callback(update, context)

    delete.assert_awaited_once_with("p2", callbacks.BUCKET_MAIN)
    dec.assert_awaited_once_with(1)
    preview.assert_awaited_once_with(
        context.bot,
        1,
        "p3",
        1,
        None,
        False,
        total=2,
        edit_message=message,
    )


@pytest.mark.asyncio
async def test_batch_browser_push_sends_records_stats_notifies_and_shows_next(
    mocker: MockerFixture,
):
    """BOT-5: batch push sends, records stats, notifies submitter, and shows next item."""
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.list_batch_files",
        side_effect=[
            ["videos/batch_p2.mp4", "videos/batch_p1.mp4"],
            ["videos/batch_p1.mp4"],
        ],
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(
            return_value={
                "user_id": 42,
                "message_id": 7,
                "notified": False,
                "source": "@u",
            }
        ),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.decrement_batch_count",
        new=mocker.AsyncMock(),
    )
    preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_batch_preview",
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
    record_pub = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_post_published",
        new=mocker.AsyncMock(),
    )
    record_app = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_approved",
        new=mocker.AsyncMock(),
    )
    notify = mocker.patch(
        "telegram_auto_poster.bot.callbacks._notify_submitter",
        new=mocker.AsyncMock(),
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.cleanup_temp_file")

    message = SimpleNamespace(
        chat_id=1, delete=mocker.AsyncMock(), edit_text=mocker.AsyncMock()
    )
    query = SimpleNamespace(
        data="/batch_push:0",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"admin_ids": [1], "target_channel_ids": [99]}
    )

    await batch_browser_callback(update, context)

    download.assert_awaited_once()
    send_media.assert_awaited_once_with(
        context.bot,
        [99],
        "/tmp/t.mp4",
        caption=callbacks.CONFIG.branding.suggestion_caption,
        supports_streaming=True,
    )
    record_pub.assert_awaited_once_with(1)
    record_app.assert_awaited_once_with("video", filename="batch_p2.mp4", source="@u")
    notify.assert_awaited_once()
    preview.assert_awaited_once_with(
        context.bot,
        1,
        "videos/batch_p1.mp4",
        0,
        [99],
        False,
        total=1,
        edit_message=message,
    )


@pytest.mark.asyncio
async def test_batch_browser_push_empty_target_channels_does_not_delete(
    mocker: MockerFixture,
):
    """BOT-5: Empty target_channel_ids aborts without deleting batch object."""
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.list_batch_files",
        new=mocker.AsyncMock(return_value=["photos/batch_a.jpg"]),
    )
    delete = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    dec = mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.decrement_batch_count",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=1,
        caption="photos/batch_a.jpg",
        reply_text=mocker.AsyncMock(),
        edit_caption=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data="/batch_push:0",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"admin_ids": [1], "target_channel_ids": []}
    )

    await batch_browser_callback(update, context)

    message.reply_text.assert_awaited_once_with("Target channel ID not set!")
    delete.assert_not_awaited()
    dec.assert_not_awaited()


@pytest.mark.asyncio
async def test_batch_browser_oob_index_and_media_caption_edit(mocker: MockerFixture):
    """BOT-4 & BOT-20: Out-of-bounds index edits media caption instead of edit_text / IndexError."""
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.list_batch_files",
        new=mocker.AsyncMock(return_value=["photos/batch_only.jpg"]),
    )
    delete = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=1,
        photo=[object()],
        caption="photos/batch_gone.jpg",
        edit_caption=mocker.AsyncMock(),
        edit_text=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data="/batch_remove:5",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await batch_browser_callback(update, context)

    delete.assert_not_awaited()
    message.edit_caption.assert_awaited_once_with("No items in batch.")
    message.edit_text.assert_not_awaited()
