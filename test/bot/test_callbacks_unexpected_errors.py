import asyncio
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot import callbacks
from telegram_auto_poster.bot.callbacks import (
    batch_browser_callback,
    notok_callback,
    ok_callback,
    open_schedule_callback,
    push_callback,
    reschedule_callback,
    restore_callback,
    schedule_browser_callback,
    schedule_callback,
    send_batch_callback,
    undo_batch_callback,
    undo_schedule_callback,
    unschedule_callback,
)
from telegram_auto_poster.config import BUCKET_MAIN, PHOTOS_PATH, SCHEDULED_PATH


@pytest.mark.asyncio
async def test_schedule_callback_hides_raw_exception_in_reply(mocker: MockerFixture):
    reply_text = mocker.AsyncMock()
    message = SimpleNamespace(reply_text=reply_text)
    query = SimpleNamespace(
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(
        callback_query=query,
        effective_user=SimpleNamespace(id=1),
    )
    context = SimpleNamespace(application=SimpleNamespace(bot_data={"admin_ids": [1]}))

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.extract_paths_from_message",
        return_value=["photos/test.jpg"],
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        side_effect=RuntimeError("boom-secret"),
    )
    record_error = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_error",
        new=mocker.AsyncMock(),
    )

    await schedule_callback(update, context)

    reply_text.assert_awaited_once_with(
        "Sorry, an unexpected error occurred. Please try again later."
    )
    assert "boom-secret" not in reply_text.await_args.args[0]
    record_error.assert_awaited_once_with(
        "processing", "Error in schedule_callback: boom-secret"
    )


@pytest.mark.asyncio
async def test_ok_callback_hides_raw_exception_in_reply(mocker: MockerFixture):
    reply_text = mocker.AsyncMock()
    message = SimpleNamespace(reply_text=reply_text)
    query = SimpleNamespace(
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
        data="ok",
    )
    update = SimpleNamespace(
        callback_query=query,
        effective_user=SimpleNamespace(id=1),
    )
    context = SimpleNamespace(bot_data={"admin_ids": [1]})

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.extract_paths_from_message",
        return_value=["photos/test.jpg"],
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(side_effect=RuntimeError("token-leak")),
    )
    record_error = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_error",
        new=mocker.AsyncMock(),
    )

    await ok_callback(update, context)

    reply_text.assert_awaited_once_with(
        "Sorry, an unexpected error occurred. Please try again later."
    )
    assert "token-leak" not in reply_text.await_args.args[0]
    record_error.assert_awaited_once_with(
        "processing", "Error in ok_callback: token-leak"
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "handler,data",
    [
        (schedule_callback, "/schedule"),
        (ok_callback, "/ok"),
        (push_callback, "/push"),
        (notok_callback, "/notok"),
        (restore_callback, "/restore"),
        (unschedule_callback, "/unschedule:0"),
        (undo_schedule_callback, "/undo_sched:1000"),
        (reschedule_callback, "/resched:1000"),
        (open_schedule_callback, "/sch_open"),
        (undo_batch_callback, "/undo_batch"),
        (send_batch_callback, "/send_batch"),
        (schedule_browser_callback, "/sch_push:0"),
        (batch_browser_callback, "/batch_push:0"),
    ],
)
async def test_all_admin_callbacks_reject_non_admin(
    mocker: MockerFixture, handler, data
):
    """BOT-1: Every admin callback handler must reject non-admin users before answering."""
    reply_text = mocker.AsyncMock()
    query = SimpleNamespace(
        message=SimpleNamespace(reply_text=reply_text, edit_text=mocker.AsyncMock()),
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=2),
        data=data,
    )
    update = SimpleNamespace(
        callback_query=query,
        effective_user=SimpleNamespace(id=2),
    )
    context = SimpleNamespace(
        bot=SimpleNamespace(),
        bot_data={"admin_ids": [1], "target_channel_ids": ["@ch"]},
        application=SimpleNamespace(
            bot_data={"admin_ids": [1], "target_channel_ids": ["@ch"]}
        ),
    )

    await handler(update, context)

    query.answer.assert_awaited_once_with(
        "У вас нет прав на это действие.", show_alert=True
    )
    reply_text.assert_not_called()


@pytest.mark.asyncio
async def test_push_callback_rejects_empty_target_channels_without_deleting(
    mocker: MockerFixture,
):
    """BOT-5: Empty target_channels must abort before prepare/delete/notify."""
    reply_text = mocker.AsyncMock()
    query = SimpleNamespace(
        message=SimpleNamespace(reply_text=reply_text, caption="photos/a.jpg"),
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
        data="/push",
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(),
        bot_data={"admin_ids": [1], "target_channel_ids": []},
    )
    prepare_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.prepare_group_items",
        new=mocker.AsyncMock(),
    )
    delete_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )

    await push_callback(update, context)

    reply_text.assert_awaited_once_with("Target channel ID not set!")
    prepare_mock.assert_not_awaited()
    delete_mock.assert_not_awaited()


@pytest.mark.asyncio
async def test_push_callback_cleans_all_handles_and_temp_files_on_send_error(
    tmp_path, mocker: MockerFixture
):
    """BOT-14: On send_group_media failure, every prepared file handle & temp file is cleaned."""
    f1 = tmp_path / "p1.jpg"
    f2 = tmp_path / "p2.jpg"
    f1.write_bytes(b"1")
    f2.write_bytes(b"2")
    fh1 = open(f1, "rb")
    fh2 = open(f2, "rb")

    query = SimpleNamespace(
        message=SimpleNamespace(
            chat_id=10,
            message_id=20,
            reply_text=mocker.AsyncMock(),
            caption="photos/p1.jpg\nphotos/p2.jpg",
        ),
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
        data="/push",
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(),
        bot_data={"admin_ids": [1], "target_channel_ids": ["@ch"]},
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.prepare_group_items",
        new=mocker.AsyncMock(
            return_value=(
                [
                    {
                        "file_name": "p1.jpg",
                        "media_type": "photo",
                        "file_prefix": "photos/",
                        "path": "photos/p1.jpg",
                        "temp_path": str(f1),
                        "file_obj": fh1,
                        "meta": None,
                    },
                    {
                        "file_name": "p2.jpg",
                        "media_type": "photo",
                        "file_prefix": "photos/",
                        "path": "photos/p2.jpg",
                        "temp_path": str(f2),
                        "file_obj": fh2,
                        "meta": None,
                    },
                ],
                "",
            )
        ),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_group_media",
        new=mocker.AsyncMock(side_effect=RuntimeError("network down")),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_error",
        new=mocker.AsyncMock(),
    )

    await push_callback(update, context)

    assert fh1.closed
    assert fh2.closed
    assert not f1.exists()
    assert not f2.exists()
    query.edit_message_reply_markup.assert_awaited_once_with(reply_markup=None)


@pytest.mark.asyncio
async def test_push_callback_prevents_concurrent_double_click(
    tmp_path, mocker: MockerFixture
):
    """BOT-24: Concurrent double-click on Push! must publish only once."""
    f1 = tmp_path / "dup.jpg"
    f1.write_bytes(b"1")
    started = asyncio.Event()
    release = asyncio.Event()

    async def _slow_send(*_args, **_kwargs):
        started.set()
        await release.wait()

    message = SimpleNamespace(
        chat_id=10,
        message_id=99,
        caption="photos/dup.jpg",
        edit_caption=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        message=message,
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
        data="/push",
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(
        bot=SimpleNamespace(),
        bot_data={"admin_ids": [1], "target_channel_ids": ["@ch"]},
    )

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.prepare_group_items",
        new=mocker.AsyncMock(
            return_value=(
                [
                    {
                        "file_name": "dup.jpg",
                        "media_type": "photo",
                        "file_prefix": "photos/",
                        "path": "photos/dup.jpg",
                        "temp_path": str(f1),
                        "file_obj": open(f1, "rb"),
                        "meta": None,
                    }
                ],
                "",
            )
        ),
    )
    send_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_group_media",
        side_effect=_slow_send,
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_post_published",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_approved",
        new=mocker.AsyncMock(),
    )

    task1 = asyncio.create_task(push_callback(update, context))
    await started.wait()
    # Second click arrives while first is in-flight
    await push_callback(update, context)
    release.set()
    await task1

    assert send_mock.call_count == 1
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_schedule_callback_uses_storage_move_file(mocker: MockerFixture):
    """BOT-18: schedule_callback must use cache-aware storage.move_file."""
    message = SimpleNamespace(
        chat_id=1,
        message_id=2,
        caption=f"{PHOTOS_PATH}/meme.jpg",
        edit_caption=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        message=message,
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
        data="/schedule",
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(application=SimpleNamespace(bot_data={"admin_ids": [1]}))
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts", return_value=[]
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.add_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash", new=mocker.AsyncMock()
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )

    await schedule_callback(update, context)

    move_file.assert_awaited_once_with(
        f"{PHOTOS_PATH}/meme.jpg",
        f"{SCHEDULED_PATH}/meme.jpg",
        bucket_name=BUCKET_MAIN,
    )
    message.edit_caption.assert_awaited_once()


@pytest.mark.asyncio
async def test_ok_callback_preserves_caption_ocr_and_group_metadata(
    mocker: MockerFixture,
):
    """BOT-27: Moving to batch preserves caption, ocr_*, and group_id."""
    message = SimpleNamespace(
        chat_id=1,
        message_id=3,
        caption=f"{PHOTOS_PATH}/orig.jpg",
        edit_caption=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        message=message,
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
        data="/ok",
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(bot_data={"admin_ids": [1]})

    full_meta = {
        "user_id": 77,
        "chat_id": 77,
        "media_type": "photo",
        "message_id": 10,
        "hash": "h123",
        "group_id": "grp-1",
        "caption": "Funny caption",
        "source": "@user",
        "ocr_text": "hello world",
        "ocr_status": "ok",
        "ocr_error": None,
        "ocr_checked_at": "2026-01-01T00:00:00+00:00",
        "ocr_duration_seconds": 0.42,
        "ocr_languages": "eng+rus",
        "notified": False,
    }
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=full_meta),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash",
        new=mocker.AsyncMock(return_value="h123"),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    store_meta = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.store_submission_metadata",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_submission_metadata",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.increment_batch_count",
        new=mocker.AsyncMock(return_value=1),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_added_to_batch",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks._notify_submitter", new=mocker.AsyncMock()
    )

    await ok_callback(update, context)

    move_file.assert_awaited_once_with(
        f"{PHOTOS_PATH}/orig.jpg",
        f"{PHOTOS_PATH}/batch_orig.jpg",
        bucket_name=BUCKET_MAIN,
    )
    store_meta.assert_awaited_once()
    kwargs = store_meta.await_args.kwargs
    assert kwargs["group_id"] == "grp-1"
    assert kwargs["caption"] == "Funny caption"
    assert kwargs["ocr_text"] == "hello world"
    assert kwargs["ocr_status"] == "ok"


@pytest.mark.asyncio
async def test_restore_callback_looks_up_basename_metadata(mocker: MockerFixture):
    """BOT-27: restore_callback passes os.path.basename(path) to get_submission_metadata."""
    message = SimpleNamespace(
        chat_id=1,
        message_id=4,
        caption="trash/photos/pic.jpg",
        edit_caption=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        message=message,
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
        data="/restore",
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))
    context = SimpleNamespace(application=SimpleNamespace(bot_data={"admin_ids": [1]}))
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.purge_expired_trash", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.restore_from_trash",
        new=mocker.AsyncMock(return_value="photos/pic.jpg"),
    )
    get_meta = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"user_id": 55}),
    )

    await restore_callback(update, context)

    get_meta.assert_awaited_once_with("pic.jpg")
    message.edit_caption.assert_awaited_once()
