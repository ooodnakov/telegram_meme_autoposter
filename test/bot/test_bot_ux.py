"""Tests for Telegram bot UX upgrades (menus, status panel, presets, edit_media, confirmations)."""

import datetime
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram import BotCommandScopeChat, BotCommandScopeDefault
from telegram_auto_poster.bot import callbacks, commands, handlers
from telegram_auto_poster.bot.bot import TelegramMemeBot
from telegram_auto_poster.utils import i18n
from telegram_auto_poster.utils.timezone import (
    UTC,
    parse_human_schedule_time,
    parse_relative_duration_seconds,
)
from telegram_auto_poster.utils.ui import (
    CALLBACK_CONFIRM_DELETE_BATCH,
    CALLBACK_CONFIRM_RESET_STATS,
    CALLBACK_RESCHEDULE_PRESET,
    CALLBACK_STATUS_ACTION,
    scheduled_result_keyboard,
)


def test_parse_relative_duration_seconds_supports_en_and_ru():
    assert parse_relative_duration_seconds("+30m") == 1800
    assert parse_relative_duration_seconds("2h") == 7200
    assert parse_relative_duration_seconds("+1h30m") == 5400
    assert parse_relative_duration_seconds("1d") == 86400
    assert parse_relative_duration_seconds("+2ч30мин") == 9000
    with pytest.raises(ValueError):
        parse_relative_duration_seconds("invalid")


def test_parse_human_schedule_time_formats(mocker: MockerFixture):
    tz_utc = datetime.timezone.utc
    mocker.patch(
        "telegram_auto_poster.utils.timezone.get_display_tz", return_value=tz_utc
    )
    now = datetime.datetime(2026, 12, 17, 14, 0, tzinfo=UTC)

    assert parse_human_schedule_time("+2h", now=now) == int(
        datetime.datetime(2026, 12, 17, 16, 0, tzinfo=UTC).timestamp()
    )
    assert parse_human_schedule_time("18:30", now=now) == int(
        datetime.datetime(2026, 12, 17, 18, 30, tzinfo=UTC).timestamp()
    )
    # Earlier time wraps to tomorrow
    assert parse_human_schedule_time("10:00", now=now) == int(
        datetime.datetime(2026, 12, 18, 10, 0, tzinfo=UTC).timestamp()
    )
    assert parse_human_schedule_time("tomorrow 09:15", now=now) == int(
        datetime.datetime(2026, 12, 18, 9, 15, tzinfo=UTC).timestamp()
    )
    assert parse_human_schedule_time("завтра 11:00", now=now) == int(
        datetime.datetime(2026, 12, 18, 11, 0, tzinfo=UTC).timestamp()
    )
    assert parse_human_schedule_time("25.12 20:00", now=now) == int(
        datetime.datetime(2026, 12, 25, 20, 0, tzinfo=UTC).timestamp()
    )


def test_scheduled_result_keyboard_uses_short_labels_for_single_and_multi():
    token = i18n._translator.set(None)
    i18n.set_locale("en")
    try:
        single = scheduled_result_keyboard(
            [(1000, "processed_very_long_uuid_name.jpg")]
        )
        assert single.inline_keyboard[0][0].text == "↩️ Undo"
        assert single.inline_keyboard[0][1].text == "⏰ Reschedule"

        multi = scheduled_result_keyboard([(1000, "a.jpg"), (2000, "b.jpg")])
        assert multi.inline_keyboard[0][0].text == "↩️ Undo #1"
        assert multi.inline_keyboard[1][0].text == "↩️ Undo #2"
    finally:
        i18n._translator.reset(token)


def test_format_review_header_shows_origin_without_duplicate_text():
    token = i18n._translator.set(None)
    i18n.set_locale("ru")
    try:
        ch = handlers._format_review_header(
            "New post", {"source": "meme_donor"}, "photo"
        )
        assert "@meme_donor" in ch
        assert "New post found" not in ch

        sugg = handlers._format_review_header(
            "New suggestion", {"user_id": 42, "source": "alice"}, "video"
        )
        assert "@alice" in sugg
        assert "🎬" in sugg

        album = handlers._format_review_header(
            "Album", {"source": "meme_donor"}, "group", group_size=3
        )
        assert "3" in album
        assert "@meme_donor" in album
    finally:
        i18n._translator.reset(token)


@pytest.mark.asyncio
async def test_handle_unsupported_message_replies_only_in_private_chat(
    mocker: MockerFixture,
):
    private_msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    private_update = SimpleNamespace(
        effective_chat=SimpleNamespace(type="private"),
        effective_user=SimpleNamespace(id=1, language_code="ru"),
        message=private_msg,
    )
    await handlers.handle_unsupported_message(private_update, SimpleNamespace())
    private_msg.reply_text.assert_awaited_once()

    group_msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    group_update = SimpleNamespace(
        effective_chat=SimpleNamespace(type="supergroup"),
        effective_user=SimpleNamespace(id=1, language_code="ru"),
        message=group_msg,
    )
    await handlers.handle_unsupported_message(group_update, SimpleNamespace())
    group_msg.reply_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_send_schedule_preview_edits_media_in_place(
    tmp_path, mocker: MockerFixture
):
    photo_file = tmp_path / "item.jpg"
    photo_file.write_bytes(b"fake-jpg")

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(photo_file), None)),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"source": "donor_ch"}),
    )
    send_media = mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_media_to_telegram",
        new=mocker.AsyncMock(),
    )

    edit_msg = SimpleNamespace(
        edit_media=mocker.AsyncMock(return_value=True),
        delete=mocker.AsyncMock(),
    )
    await callbacks.send_schedule_preview(
        SimpleNamespace(),
        1,
        "scheduled/item.jpg",
        1,
        total=4,
        scheduled_ts=1700000000,
        edit_message=edit_msg,
    )

    edit_msg.edit_media.assert_awaited_once()
    edit_msg.delete.assert_not_awaited()
    send_media.assert_not_awaited()
    media_arg = edit_msg.edit_media.await_args.kwargs["media"]
    assert "2 / 4" in media_arg.caption
    assert "@donor_ch" in media_arg.caption
    assert media_arg.caption.endswith("scheduled/item.jpg")


@pytest.mark.asyncio
async def test_reschedule_preset_callback_updates_schedule_and_edits_prompt(
    mocker: MockerFixture,
):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/a.jpg", 1000)],
    )
    add_post = mocker.patch("telegram_auto_poster.bot.callbacks.db.add_scheduled_post")
    record_sched = mocker.patch(
        "telegram_auto_poster.bot.callbacks.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )
    message = SimpleNamespace(
        chat_id=10,
        text="⏰ Current time: ...\nscheduled/a.jpg",
        caption=None,
        edit_text=mocker.AsyncMock(),
        reply_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data=f"{CALLBACK_RESCHEDULE_PRESET}:1000:1h",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(
        callback_query=query,
        effective_user=SimpleNamespace(id=1, language_code="en"),
    )
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]})

    await callbacks.reschedule_preset_callback(update, context)

    add_post.assert_called_once()
    assert add_post.call_args.args[1] == "scheduled/a.jpg"
    record_sched.assert_awaited_once()
    assert record_sched.await_args.kwargs["is_reschedule"] is True
    message.edit_text.assert_awaited_once()
    assert "scheduled/a.jpg" in message.edit_text.await_args.args[0]


@pytest.mark.asyncio
async def test_delete_batch_and_reset_stats_require_confirmation_and_callbacks_execute(
    mocker: MockerFixture,
):
    # /delete_batch without confirm -> asks confirmation
    msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=1, language_code="en"),
        message=msg,
    )
    context = SimpleNamespace(args=[], bot_data={"admin_ids": [1]})
    mocker.patch.object(
        commands.storage,
        "list_files",
        new=mocker.AsyncMock(side_effect=[["photos/batch_1.jpg"], []]),
    )
    delete_file = mocker.patch.object(
        commands.storage, "delete_file", new=mocker.AsyncMock()
    )
    await commands.delete_batch_command(update, context)
    delete_file.assert_not_awaited()
    markup = msg.reply_text.await_args.kwargs["reply_markup"]
    assert (
        markup.inline_keyboard[0][0].callback_data
        == f"{CALLBACK_CONFIRM_DELETE_BATCH}:yes"
    )

    # Confirm callback deletes batch
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.list_batch_files",
        new=mocker.AsyncMock(return_value=["photos/batch_1.jpg"]),
    )
    cb_delete = mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.delete_file",
        new=mocker.AsyncMock(),
    )
    cb_dec = mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.decrement_batch_count",
        new=mocker.AsyncMock(),
    )
    cb_msg = SimpleNamespace(text="Delete?", caption=None, edit_text=mocker.AsyncMock())
    cb_query = SimpleNamespace(
        data=f"{CALLBACK_CONFIRM_DELETE_BATCH}:yes",
        message=cb_msg,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    await callbacks.confirm_delete_batch_callback(
        SimpleNamespace(
            callback_query=cb_query,
            effective_user=SimpleNamespace(id=1, language_code="en"),
        ),
        SimpleNamespace(bot_data={"admin_ids": [1]}),
    )
    cb_delete.assert_awaited_once()
    cb_dec.assert_awaited_once_with(1)
    cb_msg.edit_text.assert_awaited_once()

    # /reset_stats without confirm -> asks confirmation, then cancel callback cancels
    rs_msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    await commands.reset_stats_command(
        SimpleNamespace(
            effective_user=SimpleNamespace(id=1, language_code="en"),
            message=rs_msg,
        ),
        SimpleNamespace(args=[], bot_data={"admin_ids": [1]}),
    )
    rs_markup = rs_msg.reply_text.await_args.kwargs["reply_markup"]
    assert (
        rs_markup.inline_keyboard[0][0].callback_data
        == f"{CALLBACK_CONFIRM_RESET_STATS}:yes"
    )

    cancel_msg = SimpleNamespace(
        text="Reset?", caption=None, edit_text=mocker.AsyncMock()
    )
    cancel_query = SimpleNamespace(
        data=f"{CALLBACK_CONFIRM_RESET_STATS}:no",
        message=cancel_msg,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    await callbacks.confirm_reset_stats_callback(
        SimpleNamespace(
            callback_query=cancel_query,
            effective_user=SimpleNamespace(id=1, language_code="en"),
        ),
        SimpleNamespace(bot_data={"admin_ids": [1]}),
    )
    cancel_msg.edit_text.assert_awaited_once_with("Statistics reset cancelled.")


@pytest.mark.asyncio
async def test_status_pause_resume_and_status_action_callback(mocker: MockerFixture):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/a.jpg", 1700000000)],
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.get_schedule_pause_state",
        return_value={"paused": False, "paused_until": None, "indefinite": False},
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.list_batch_files",
        new=mocker.AsyncMock(return_value=["photos/batch_1.jpg"]),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_trashed_posts_count",
        new=mocker.AsyncMock(return_value=2),
    )

    msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    await commands.status_command(
        SimpleNamespace(
            effective_user=SimpleNamespace(id=1, language_code="en"),
            message=msg,
        ),
        SimpleNamespace(bot_data={"admin_ids": [1]}),
    )
    msg.reply_text.assert_awaited_once()
    assert "Queue: 1" in msg.reply_text.await_args.args[0]

    # /pause 2h and /resume
    set_pause = mocker.patch(
        "telegram_auto_poster.bot.commands.set_schedule_pause",
        return_value={"paused": True, "paused_until": 1700007200, "indefinite": False},
    )
    pause_msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    await commands.pause_command(
        SimpleNamespace(
            effective_user=SimpleNamespace(id=1, language_code="en"),
            message=pause_msg,
        ),
        SimpleNamespace(args=["2h"], bot_data={"admin_ids": [1]}),
    )
    set_pause.assert_called_once()
    assert set_pause.call_args.kwargs["paused"] is True
    assert set_pause.call_args.kwargs["until_ts"] is not None

    resume_msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    await commands.resume_command(
        SimpleNamespace(
            effective_user=SimpleNamespace(id=1, language_code="en"),
            message=resume_msg,
        ),
        SimpleNamespace(bot_data={"admin_ids": [1]}),
    )
    assert set_pause.call_args.kwargs["paused"] is False

    # Status panel pause toggle callback
    cb_pause = mocker.patch("telegram_auto_poster.bot.callbacks.set_schedule_pause")
    status_msg = SimpleNamespace(chat_id=10, edit_text=mocker.AsyncMock())
    status_query = SimpleNamespace(
        data=f"{CALLBACK_STATUS_ACTION}:pause",
        message=status_msg,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    await callbacks.status_action_callback(
        SimpleNamespace(
            callback_query=status_query,
            effective_user=SimpleNamespace(id=1, language_code="en"),
        ),
        SimpleNamespace(bot=SimpleNamespace(), bot_data={"admin_ids": [1]}),
    )
    cb_pause.assert_called_once_with(paused=True, until_ts=None)
    status_msg.edit_text.assert_awaited_once()


@pytest.mark.asyncio
async def test_register_bot_commands_sets_default_and_admin_scopes(
    mocker: MockerFixture,
):
    cfg = SimpleNamespace(
        bot=SimpleNamespace(
            bot_token=SimpleNamespace(get_secret_value=lambda: "tok"),
            bot_chat_id=100,
            admin_ids=[100, 200],
        )
    )
    bot_wrapper = TelegramMemeBot(cfg)
    set_my_commands = mocker.AsyncMock()
    app = SimpleNamespace(bot=SimpleNamespace(set_my_commands=set_my_commands))

    await bot_wrapper._register_bot_commands(app)

    # 1 default scope + 2 unique admin/chat targets (100 and 200)
    assert set_my_commands.await_count == 3
    scopes = [call.kwargs["scope"] for call in set_my_commands.await_args_list]
    assert isinstance(scopes[0], BotCommandScopeDefault)
    chat_scopes = {s.chat_id for s in scopes[1:] if isinstance(s, BotCommandScopeChat)}
    assert chat_scopes == {100, 200}
