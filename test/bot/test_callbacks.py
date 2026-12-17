"""Performance and responsiveness unit tests for moderation callbacks."""

import datetime
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot.callbacks import notok_callback, ok_callback
from telegram_auto_poster.config import BUCKET_MAIN, PHOTOS_PATH
from telegram_auto_poster.utils.timezone import UTC
from telegram_auto_poster.utils.ui import CALLBACK_NOTOK, CALLBACK_OK


def _make_query_and_context(
    mocker: MockerFixture, data: str, caption: str
) -> tuple[SimpleNamespace, SimpleNamespace, SimpleNamespace]:
    message = SimpleNamespace(
        chat_id=42,
        message_id=100,
        caption=caption,
        text=None,
        edit_caption=mocker.AsyncMock(),
        edit_text=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data=data,
        message=message,
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(
        callback_query=query,
        effective_user=SimpleNamespace(id=1, language_code="en"),
    )
    context = SimpleNamespace(
        bot=SimpleNamespace(),
        bot_data={"admin_ids": [1], "target_channel_ids": ["@ch"]},
    )
    return update, query, context


@pytest.mark.asyncio
async def test_notok_callback_skips_purge_and_edits_before_notifying(
    mocker: MockerFixture,
):
    update, query, context = _make_query_and_context(
        mocker, CALLBACK_NOTOK, f"{PHOTOS_PATH}/a.jpg\n{PHOTOS_PATH}/b.jpg"
    )
    order: list[str] = []

    async def _edit_caption(*_args, **_kwargs):
        order.append("edit")

    async def _notify(*_args, **_kwargs):
        order.append("notify")

    query.message.edit_caption.side_effect = _edit_caption
    purge_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.purge_expired_trash",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"user_id": 7, "source": "@u"}),
    )
    expires = datetime.datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.move_to_trash",
        new=mocker.AsyncMock(
            side_effect=[
                ("trash/photos/a.jpg", expires, expires),
                ("trash/photos/b.jpg", expires, expires),
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_rejected",
        new=mocker.AsyncMock(),
    )
    notify_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks._notify_submitter",
        new=mocker.AsyncMock(side_effect=_notify),
    )

    await notok_callback(update, context)

    purge_mock.assert_not_awaited()
    assert notify_mock.await_count == 2
    assert order == ["edit", "notify", "notify"]


@pytest.mark.asyncio
async def test_ok_callback_skips_file_exists_and_second_meta_read_and_edits_first(
    mocker: MockerFixture,
):
    update, query, context = _make_query_and_context(
        mocker, CALLBACK_OK, f"{PHOTOS_PATH}/item.jpg"
    )
    order: list[str] = []

    async def _edit_caption(*_args, **_kwargs):
        order.append("edit")

    async def _notify(*_args, **_kwargs):
        order.append("notify")

    query.message.edit_caption.side_effect = _edit_caption
    file_exists_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    meta = {"user_id": 55, "message_id": 10, "notified": False, "hash": "abc"}
    get_meta_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=meta),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash",
        new=mocker.AsyncMock(return_value="abc"),
    )
    move_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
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
    notify_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks._notify_submitter",
        new=mocker.AsyncMock(side_effect=_notify),
    )

    await ok_callback(update, context)

    file_exists_mock.assert_not_awaited()
    get_meta_mock.assert_awaited_once_with(f"{PHOTOS_PATH}/item.jpg")
    move_mock.assert_awaited_once_with(
        f"{PHOTOS_PATH}/item.jpg",
        f"{PHOTOS_PATH}/batch_item.jpg",
        bucket_name=BUCKET_MAIN,
    )
    notify_mock.assert_awaited_once()
    assert notify_mock.await_args.args[1] == meta
    assert order == ["edit", "notify"]
