import datetime
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot import callbacks
from telegram_auto_poster.bot.callbacks import (
    ok_callback,
    open_schedule_callback,
    reschedule_callback,
    schedule_callback,
    send_batch_callback,
    undo_batch_callback,
    undo_schedule_callback,
)
from telegram_auto_poster.bot.commands import schedule_command
from telegram_auto_poster.config import BUCKET_MAIN
from telegram_auto_poster.utils.ui import (
    CALLBACK_OK,
    CALLBACK_OPEN_SCHEDULE,
    CALLBACK_RESCHEDULE,
    CALLBACK_SCHEDULE,
    CALLBACK_SEND_BATCH,
    CALLBACK_UNDO_BATCH,
    CALLBACK_UNDO_SCHEDULE,
)

ADMIN_ID = 1
NON_ADMIN_ID = 999
BOT_DATA = {
    "admin_ids": [ADMIN_ID],
    "target_channel_ids": ["@channel"],
    "prompt_target_channel": False,
}


def _context(mocker: MockerFixture) -> SimpleNamespace:
    bot = SimpleNamespace(send_media_group=mocker.AsyncMock())
    return SimpleNamespace(
        bot=bot,
        bot_data=BOT_DATA,
        application=SimpleNamespace(bot_data=BOT_DATA),
    )


def _query(
    mocker: MockerFixture,
    data: str,
    *,
    text: str | None = None,
    caption: str | None = None,
    user_id: int = ADMIN_ID,
    message_id: int = 100,
) -> SimpleNamespace:
    message = SimpleNamespace(
        caption=caption,
        text=text,
        chat_id=42,
        message_id=message_id,
        edit_text=mocker.AsyncMock(),
        edit_caption=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    return SimpleNamespace(
        data=data,
        message=message,
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=user_id),
    )


def _update(
    query: SimpleNamespace,
    *,
    user_id: int | None = None,
    language_code: str = "en",
) -> SimpleNamespace:
    uid = query.from_user.id if user_id is None else user_id
    return SimpleNamespace(
        callback_query=query,
        effective_user=SimpleNamespace(id=uid, language_code=language_code),
    )


@pytest.mark.asyncio
async def test_schedule_callback_attaches_result_keyboard(mocker: MockerFixture):
    query = _query(
        mocker,
        CALLBACK_SCHEDULE,
        caption="New post found\nphotos/processed_x.jpg",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts", return_value=[]
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.add_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )

    await schedule_callback(_update(query), context)

    move_file.assert_awaited_once_with(
        "photos/processed_x.jpg",
        "scheduled/processed_x.jpg",
        bucket_name=BUCKET_MAIN,
    )
    markup = query.message.edit_caption.await_args.kwargs["reply_markup"]
    first_row = markup.inline_keyboard[0]
    assert first_row[0].text == "↩️ Undo"
    assert first_row[0].callback_data.startswith(f"{CALLBACK_UNDO_SCHEDULE}:")
    assert first_row[1].callback_data.startswith(f"{CALLBACK_RESCHEDULE}:")
    assert markup.inline_keyboard[-1][0].text == "📅 Scheduled posts"
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_schedule_callback_forwards_interval_and_jitter(mocker: MockerFixture):
    query = _query(
        mocker,
        CALLBACK_SCHEDULE,
        caption="New post found\nphotos/processed_slot.jpg",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts", return_value=[]
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.add_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch.object(callbacks.CONFIG.schedule, "interval_minutes", 45)
    mocker.patch.object(callbacks.CONFIG.schedule, "jitter_minutes", 12)
    slot_mock = mocker.patch(
        "telegram_auto_poster.bot.callbacks.find_next_available_slot",
        return_value=datetime.datetime(2026, 4, 1, 12, 0, tzinfo=datetime.UTC),
    )

    await schedule_callback(_update(query), context)

    slot_mock.assert_called_once()
    assert slot_mock.call_args.kwargs["interval_minutes"] == 45
    assert slot_mock.call_args.kwargs["jitter_minutes"] == 12


@pytest.mark.asyncio
async def test_ok_callback_attaches_batch_result_keyboard_and_paths(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        CALLBACK_OK,
        caption="New post found\nphotos/processed_x.jpg",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash",
        new=mocker.AsyncMock(return_value=None),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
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
        "telegram_auto_poster.bot.callbacks._notify_submitter",
        new=mocker.AsyncMock(),
    )

    await ok_callback(_update(query), context)

    move_file.assert_awaited_once_with(
        "photos/processed_x.jpg",
        "photos/batch_processed_x.jpg",
        bucket_name=BUCKET_MAIN,
    )
    summary = query.message.edit_caption.await_args.args[0]
    assert "photos/batch_processed_x.jpg" in summary
    markup = query.message.edit_caption.await_args.kwargs["reply_markup"]
    row = markup.inline_keyboard[0]
    assert row[0].callback_data == CALLBACK_UNDO_BATCH
    assert row[1].callback_data == CALLBACK_SEND_BATCH
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_undo_schedule_restores_post_using_move_file_and_review_keyboard(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        f"{CALLBACK_UNDO_SCHEDULE}:1000",
        text="Scheduled posts:\nprocessed_x.jpg → 01-01 10:00",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/processed_x.jpg", 1000)],
    )
    remove = mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    record_unscheduled = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_unscheduled",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )

    await undo_schedule_callback(_update(query), context)

    remove.assert_called_once_with("scheduled/processed_x.jpg")
    record_unscheduled.assert_awaited_once()
    move_file.assert_awaited_once_with(
        "scheduled/processed_x.jpg",
        "photos/processed_x.jpg",
        bucket_name=BUCKET_MAIN,
    )

    text = query.message.edit_text.await_args.args[0]
    assert text == "Returned to review:\nphotos/processed_x.jpg"
    markup = query.message.edit_text.await_args.kwargs["reply_markup"]
    assert markup.inline_keyboard[0][1].text == "⏰ Schedule"
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_undo_schedule_rolls_back_db_when_move_file_fails(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        f"{CALLBACK_UNDO_SCHEDULE}:1000",
        text="Scheduled posts:\nprocessed_x.jpg → 01-01 10:00",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/processed_x.jpg", 1000)],
    )
    remove = mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    add = mocker.patch("telegram_auto_poster.bot.callbacks.db.add_scheduled_post")
    record_error = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_error",
        new=mocker.AsyncMock(),
    )
    record_unscheduled = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_unscheduled",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=False),
    )

    await undo_schedule_callback(_update(query), context)

    remove.assert_called_once_with("scheduled/processed_x.jpg")
    add.assert_called_once_with(1000, "scheduled/processed_x.jpg")
    record_error.assert_awaited_once()
    record_unscheduled.assert_not_awaited()
    query.message.reply_text.assert_awaited_once()
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_undo_schedule_does_not_reinsert_db_row_after_move_succeeds(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        f"{CALLBACK_UNDO_SCHEDULE}:1000",
        text="Scheduled posts:\nbatch_processed_x.jpg → 01-01 10:00",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/batch_processed_x.jpg", 1000)],
    )
    remove = mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    add = mocker.patch("telegram_auto_poster.bot.callbacks.db.add_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.increment_batch_count",
        new=mocker.AsyncMock(side_effect=RuntimeError("valkey down")),
    )
    record_error = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_error",
        new=mocker.AsyncMock(),
    )

    await undo_schedule_callback(_update(query), context)

    remove.assert_called_once_with("scheduled/batch_processed_x.jpg")
    move_file.assert_awaited_once_with(
        "scheduled/batch_processed_x.jpg",
        "photos/batch_processed_x.jpg",
        bucket_name=BUCKET_MAIN,
    )
    add.assert_not_called()
    record_error.assert_awaited_once()
    query.message.reply_text.assert_awaited_once()
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_undo_schedule_keeps_remaining_entries_and_reposts_review(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        f"{CALLBACK_UNDO_SCHEDULE}:1000",
        text=(
            "Scheduled posts:\n"
            "processed_a.jpg → 01-01 10:00\n"
            "processed_b.jpg → 01-01 11:00"
        ),
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[
            ("scheduled/processed_a.jpg", 1000),
            ("scheduled/processed_b.jpg", 2000),
        ],
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_unscheduled",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )

    await undo_schedule_callback(_update(query), context)

    summary = query.message.edit_text.await_args.args[0]
    assert "processed_b.jpg" in summary
    assert "processed_a.jpg" not in summary
    query.message.reply_text.assert_awaited_once()
    assert (
        query.message.reply_text.await_args.args[0]
        == "Returned to review:\nphotos/processed_a.jpg"
    )
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_reschedule_prompt_contains_scheduled_path(mocker: MockerFixture):
    query = _query(mocker, f"{CALLBACK_RESCHEDULE}:1000")
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/processed_x.jpg", 1000)],
    )

    await reschedule_callback(_update(query), context)

    prompt = query.message.reply_text.await_args.args[0]
    assert "scheduled/processed_x.jpg" in prompt
    assert "/schedule" in prompt


@pytest.mark.asyncio
async def test_open_schedule_callback_opens_preview(mocker: MockerFixture):
    query = _query(mocker, CALLBACK_OPEN_SCHEDULE)
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/processed_x.jpg", 1000)],
    )
    send_preview = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_schedule_preview",
        new=mocker.AsyncMock(),
    )

    await open_schedule_callback(_update(query), context)

    send_preview.assert_awaited_once_with(
        context.bot,
        42,
        "scheduled/processed_x.jpg",
        0,
        ["@channel"],
        False,
        total=1,
        scheduled_ts=1000,
    )


@pytest.mark.asyncio
async def test_undo_batch_restores_files_metadata_and_batch_counter(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        CALLBACK_UNDO_BATCH,
        text=(
            "Added to batch: 1 photos, 0 videos.\n"
            "There are 1 items in the batch.\n"
            "photos/batch_processed_x.jpg"
        ),
    )
    context = _context(mocker)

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
        "notified": True,
    }
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=full_meta),
    )
    store_meta = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.store_submission_metadata",
        new=mocker.AsyncMock(),
    )
    mark_notified = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.mark_notified",
        new=mocker.AsyncMock(),
    )
    delete_meta = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_submission_metadata",
        new=mocker.AsyncMock(),
    )
    decrement = mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.decrement_batch_count",
        new=mocker.AsyncMock(),
    )

    await undo_batch_callback(_update(query), context)

    move_file.assert_awaited_once_with(
        "photos/batch_processed_x.jpg",
        "photos/processed_x.jpg",
        bucket_name=BUCKET_MAIN,
    )
    store_meta.assert_awaited_once()
    assert store_meta.await_args.args[0] == "photos/processed_x.jpg"
    assert store_meta.await_args.kwargs["ocr_text"] == "hello world"
    assert store_meta.await_args.kwargs["group_id"] == "grp-1"
    assert store_meta.await_args.kwargs["caption"] == "Funny caption"
    mark_notified.assert_awaited_once_with("photos/processed_x.jpg")
    delete_meta.assert_awaited_once_with("photos/batch_processed_x.jpg")
    decrement.assert_awaited_once_with(1)
    assert (
        query.message.edit_text.await_args.args[0]
        == "Returned to review:\nphotos/processed_x.jpg"
    )
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_undo_batch_skips_missing_files_without_decrementing_counter(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        CALLBACK_UNDO_BATCH,
        text="Added to batch: 1 photos.\nphotos/batch_processed_x.jpg",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    decrement = mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.decrement_batch_count",
        new=mocker.AsyncMock(),
    )

    await undo_batch_callback(_update(query), context)

    move_file.assert_not_awaited()
    decrement.assert_not_awaited()
    query.message.reply_text.assert_awaited_once_with("Nothing to undo.")
    query.message.edit_text.assert_not_awaited()
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_undo_batch_without_batch_paths_reports_nothing(mocker: MockerFixture):
    query = _query(mocker, CALLBACK_UNDO_BATCH, text="Added to batch: 0 photos.")
    context = _context(mocker)

    await undo_batch_callback(_update(query), context)

    query.message.reply_text.assert_awaited_once_with("Nothing to undo.")
    query.message.edit_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_send_batch_callback_sends_to_target_channels(mocker: MockerFixture):
    query = _query(mocker, CALLBACK_SEND_BATCH)
    context = _context(mocker)

    send = mocker.patch(
        "telegram_auto_poster.bot.commands.send_batch_to_channels",
        new=mocker.AsyncMock(return_value=2),
    )

    await send_batch_callback(_update(query), context)

    send.assert_awaited_once_with(context, ["@channel"])
    assert query.message.edit_text.await_args.args[0] == "Batch sent: 2 items."
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "handler,data",
    [
        (undo_schedule_callback, f"{CALLBACK_UNDO_SCHEDULE}:1000"),
        (reschedule_callback, f"{CALLBACK_RESCHEDULE}:1000"),
        (open_schedule_callback, CALLBACK_OPEN_SCHEDULE),
        (undo_batch_callback, CALLBACK_UNDO_BATCH),
        (send_batch_callback, CALLBACK_SEND_BATCH),
    ],
)
async def test_result_action_callbacks_reject_non_admin(
    mocker: MockerFixture, handler, data
):
    query = _query(
        mocker,
        data,
        text="Scheduled posts:\nprocessed_x.jpg → 01-01 10:00\nphotos/batch_processed_x.jpg",
        user_id=NON_ADMIN_ID,
    )
    context = _context(mocker)
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    send = mocker.patch(
        "telegram_auto_poster.bot.commands.send_batch_to_channels",
        new=mocker.AsyncMock(return_value=1),
    )

    await handler(_update(query, user_id=NON_ADMIN_ID), context)

    query.answer.assert_awaited_once_with(
        "У вас нет прав на это действие.", show_alert=True
    )
    move_file.assert_not_awaited()
    send.assert_not_awaited()
    query.message.edit_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_schedule_command_accepts_path_in_reply_text(mocker: MockerFixture):
    message = SimpleNamespace(
        reply_to_message=SimpleNamespace(
            caption=None, text="Reschedule:\nscheduled/processed_x.jpg"
        ),
        reply_text=mocker.AsyncMock(),
    )
    update = SimpleNamespace(
        message=message,
        effective_user=SimpleNamespace(id=ADMIN_ID),
    )
    context = SimpleNamespace(
        args=["2030-01-01", "10:00"],
        bot_data=BOT_DATA,
        application=SimpleNamespace(bot_data=BOT_DATA),
    )

    mocker.patch(
        "telegram_auto_poster.bot.commands._add_media_hash", new=mocker.AsyncMock()
    )
    add = mocker.patch("telegram_auto_poster.bot.commands.db.add_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.commands.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )

    await schedule_command(update, context)

    add.assert_called_once()
    assert add.call_args.args[1] == "scheduled/processed_x.jpg"
    message.reply_text.assert_awaited_once()


class _FakeMessage:
    """Minimal editable Telegram message used for the schedule→undo flow."""

    def __init__(self, caption: str):
        self.caption: str | None = caption
        self.text: str | None = None
        self.chat_id = 42
        self.message_id = 200
        self.reply_markup = None
        self.replies: list[str] = []

    async def edit_caption(self, caption, reply_markup=None):
        self.caption = caption
        self.reply_markup = reply_markup

    async def edit_text(self, text, reply_markup=None):
        self.caption = None
        self.text = text
        self.reply_markup = reply_markup

    async def reply_text(self, text, reply_markup=None):
        self.replies.append(text)


@pytest.mark.asyncio
async def test_schedule_then_undo_round_trip(mocker: MockerFixture):
    scheduled: list[tuple[str, int]] = []

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        side_effect=lambda *a, **k: list(scheduled),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.add_scheduled_post",
        side_effect=lambda ts, path: scheduled.append((path, ts)),
    )

    def _remove(path: str) -> None:
        scheduled[:] = [item for item in scheduled if item[0] != path]

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.remove_scheduled_post",
        side_effect=_remove,
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_unscheduled",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    move_file = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )

    message = _FakeMessage("New post found\nphotos/processed_x.jpg")
    query = SimpleNamespace(
        data=CALLBACK_SCHEDULE,
        message=message,
        answer=mocker.AsyncMock(),
        edit_message_reply_markup=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=ADMIN_ID),
    )
    context = _context(mocker)

    await schedule_callback(_update(query), context)

    assert scheduled
    undo_button = message.reply_markup.inline_keyboard[0][0]
    assert undo_button.callback_data.startswith(f"{CALLBACK_UNDO_SCHEDULE}:")

    query.data = undo_button.callback_data
    await undo_schedule_callback(_update(query), context)

    assert scheduled == []
    assert move_file.await_count == 2
    assert move_file.await_args_list[0].args == (
        "photos/processed_x.jpg",
        "scheduled/processed_x.jpg",
    )
    assert move_file.await_args_list[1].args == (
        "scheduled/processed_x.jpg",
        "photos/processed_x.jpg",
    )
    assert message.caption == "Returned to review:\nphotos/processed_x.jpg"
    assert message.reply_markup.inline_keyboard[0][1].text == "⏰ Schedule"
    assert not callbacks._IN_FLIGHT_KEYS


@pytest.mark.asyncio
async def test_schedule_callback_localizes_result_keyboard_in_russian(
    mocker: MockerFixture,
):
    query = _query(
        mocker,
        CALLBACK_SCHEDULE,
        caption="New post found\nphotos/processed_x.jpg",
    )
    context = _context(mocker)

    mocker.patch(
        "telegram_auto_poster.bot.callbacks._add_media_hash", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts", return_value=[]
    )
    mocker.patch("telegram_auto_poster.bot.callbacks.db.add_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )

    await schedule_callback(_update(query, language_code="ru"), context)

    markup = query.message.edit_caption.await_args.kwargs["reply_markup"]
    first_row = markup.inline_keyboard[0]
    assert first_row[0].text == "↩️ Отменить"
    assert first_row[1].text == "⏰ Перенести"
    assert markup.inline_keyboard[-1][0].text == "📅 Открыть очередь"
    assert not callbacks._IN_FLIGHT_KEYS
