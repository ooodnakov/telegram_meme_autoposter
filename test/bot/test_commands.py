import asyncio
import datetime
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    DOWNLOADS_PATH,
    PHOTOS_PATH,
    SCHEDULED_PATH,
)


@pytest.fixture
def commands():
    from telegram_auto_poster.bot import commands as commands_module

    return commands_module


@pytest.fixture
def mock_bot_and_context(mocker: MockerFixture, commands):
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=1),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
        effective_message=SimpleNamespace(message_id=1),
    )
    bot = SimpleNamespace(
        send_media_group=mocker.AsyncMock(),
        send_message=mocker.AsyncMock(),
    )
    context = SimpleNamespace(
        bot=bot,
        bot_data={
            "target_channel_ids": [123],
            "photo_batch": ["file1"],
            "video_batch": ["file2"],
        },
    )
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    return update, context


@pytest.mark.asyncio
async def test_send_batch_photo_closes_file_and_cleans(
    tmp_path, mocker: MockerFixture, mock_bot_and_context, commands
):
    temp_file = tmp_path / "photo.jpg"
    temp_file.write_bytes(b"data")
    mocker.patch.object(
        commands,
        "list_batch_files",
        new=mocker.AsyncMock(return_value=["photos/batch_photo.jpg"]),
    )
    mocker.patch(
        "telegram_auto_poster.bot.commands.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(temp_file), "image/jpeg")),
    )
    send_single = mocker.patch(
        "telegram_auto_poster.bot.commands.send_media_to_telegram",
        new=mocker.AsyncMock(),
    )
    mock_storage = mocker.patch("telegram_auto_poster.bot.commands.storage")
    mock_storage.get_submission_metadata = mocker.AsyncMock(return_value=None)
    mock_storage.delete_file = mocker.AsyncMock()
    mock_storage.mark_notified = mocker.AsyncMock()
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.record_approved = mocker.AsyncMock()
    mock_stats.record_batch_sent = mocker.AsyncMock()
    mock_stats.record_post_published = mocker.AsyncMock()
    mock_stats.record_error = mocker.AsyncMock()
    mock_cleanup = mocker.patch("telegram_auto_poster.bot.commands.cleanup_temp_file")
    mocker.patch(
        "telegram_auto_poster.bot.commands.notify_user", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands.db, "decrement_batch_count", new=mocker.AsyncMock())

    update, context = mock_bot_and_context

    await commands.send_batch_command(update, context)

    # Single-item batch falls back to send_media_to_telegram (not send_media_group)
    context.bot.send_media_group.assert_not_awaited()
    send_single.assert_awaited_once_with(
        context.bot,
        [123],
        str(temp_file),
        caption=None,
        supports_streaming=False,
    )
    mock_cleanup.assert_called_once_with(str(temp_file))


@pytest.mark.asyncio
async def test_start_command(mocker: MockerFixture, commands):
    """Test the start command."""
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    await commands.start_command(update, context)
    update.message.reply_text.assert_awaited_once_with(
        "Привет! Присылай сюда свои мемы)"
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "user_id, has_admin",
    [
        (456, False),
        (123, True),
    ],
)
async def test_help_command(mocker: MockerFixture, commands, user_id, has_admin):
    """Test the help command for different user roles."""
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=user_id),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = SimpleNamespace(bot_data={"admin_ids": [123]})
    await commands.help_command(update, context)
    update.message.reply_text.assert_awaited_once()
    call_args = update.message.reply_text.call_args[0][0]
    assert "Команды пользователя:" in call_args
    assert ("Команды администратора:" in call_args) == has_admin


@pytest.mark.asyncio
async def test_get_chat_id_command(mocker: MockerFixture, commands):
    """Test the get_chat_id command under default ru and explicit en locales."""
    update_ru = SimpleNamespace(
        effective_chat=SimpleNamespace(id=789),
        effective_user=SimpleNamespace(id=1),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    await commands.get_chat_id_command(update_ru, context)
    update_ru.message.reply_text.assert_awaited_once_with("ID этого чата: 789")

    update_en = SimpleNamespace(
        effective_chat=SimpleNamespace(id=789),
        effective_user=SimpleNamespace(id=2, language_code="en"),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    await commands.get_chat_id_command(update_en, context)
    update_en.message.reply_text.assert_awaited_once_with("This chat ID is: 789")


@pytest.mark.asyncio
async def test_send_batch_video_closes_file_and_cleans(
    tmp_path, mocker: MockerFixture, mock_bot_and_context, commands
):
    temp_file = tmp_path / "video.mp4"
    temp_file.write_bytes(b"data")
    mocker.patch.object(
        commands,
        "list_batch_files",
        new=mocker.AsyncMock(return_value=["videos/batch_video.mp4"]),
    )
    mocker.patch(
        "telegram_auto_poster.bot.commands.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(temp_file), "video/mp4")),
    )
    send_single = mocker.patch(
        "telegram_auto_poster.bot.commands.send_media_to_telegram",
        new=mocker.AsyncMock(),
    )
    mock_storage = mocker.patch("telegram_auto_poster.bot.commands.storage")
    mock_storage.get_submission_metadata = mocker.AsyncMock(return_value=None)
    mock_storage.delete_file = mocker.AsyncMock()
    mock_storage.mark_notified = mocker.AsyncMock()
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.record_approved = mocker.AsyncMock()
    mock_stats.record_batch_sent = mocker.AsyncMock()
    mock_stats.record_post_published = mocker.AsyncMock()
    mock_stats.record_error = mocker.AsyncMock()
    mock_cleanup = mocker.patch("telegram_auto_poster.bot.commands.cleanup_temp_file")
    mocker.patch(
        "telegram_auto_poster.bot.commands.notify_user", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands.db, "decrement_batch_count", new=mocker.AsyncMock())

    update, context = mock_bot_and_context

    await commands.send_batch_command(update, context)

    context.bot.send_media_group.assert_not_awaited()
    send_single.assert_awaited_once_with(
        context.bot,
        [123],
        str(temp_file),
        caption=None,
        supports_streaming=True,
    )
    mock_cleanup.assert_called_once_with(str(temp_file))


@pytest.mark.asyncio
async def test_send_batch_chunks_ten_items_into_one_media_group(
    tmp_path, mocker: MockerFixture, mock_bot_and_context, commands
):
    paths = []
    download_results = []
    metadata_map = {}
    for idx in range(10):
        file_name = f"img_{idx}.jpg"
        file_path = tmp_path / file_name
        file_path.write_bytes(str(idx).encode())
        paths.append(f"photos/{file_name}")
        download_results.append((str(file_path), "ext"))
        metadata_map[file_name] = None

    mocker.patch.object(
        commands,
        "list_batch_files",
        new=mocker.AsyncMock(return_value=paths),
    )
    mocker.patch(
        "telegram_auto_poster.bot.commands.download_from_minio",
        side_effect=download_results,
    )
    mock_storage = mocker.patch("telegram_auto_poster.bot.commands.storage")
    mock_storage.get_submission_metadata = mocker.AsyncMock(
        side_effect=lambda name: metadata_map[name]
    )
    mock_storage.delete_file = mocker.AsyncMock()
    mock_storage.mark_notified = mocker.AsyncMock()
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.record_approved = mocker.AsyncMock()
    mock_stats.record_batch_sent = mocker.AsyncMock()
    mock_stats.record_post_published = mocker.AsyncMock()
    mock_stats.record_error = mocker.AsyncMock()
    mock_cleanup = mocker.patch("telegram_auto_poster.bot.commands.cleanup_temp_file")
    mocker.patch(
        "telegram_auto_poster.bot.commands.notify_user", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands.db, "decrement_batch_count", new=mocker.AsyncMock())

    update, context = mock_bot_and_context

    await commands.send_batch_command(update, context)

    context.bot.send_media_group.assert_awaited_once()
    first_call = context.bot.send_media_group.await_args_list[0].kwargs
    assert len(first_call["media"]) == 10
    for file_name in metadata_map:
        mock_cleanup.assert_any_call(str(tmp_path / file_name))


@pytest.mark.asyncio
async def test_send_batch_separates_documents_and_11th_item_fallback(
    tmp_path, mocker: MockerFixture, mock_bot_and_context, commands
):
    """Ensure 11 photos + 1 document never mix docs or send 1-item media groups."""
    paths = []
    download_results = []
    for idx in range(11):
        f = tmp_path / f"p_{idx}.jpg"
        f.write_bytes(b"img")
        paths.append(f"photos/batch_p_{idx}.jpg")
        download_results.append((str(f), "image/jpeg"))
    doc = tmp_path / "memo.pdf"
    doc.write_bytes(b"%PDF")
    paths.append("photos/batch_memo.pdf")
    download_results.append((str(doc), "application/pdf"))

    mocker.patch.object(
        commands, "list_batch_files", new=mocker.AsyncMock(return_value=paths)
    )
    mocker.patch(
        "telegram_auto_poster.bot.commands.download_from_minio",
        side_effect=download_results,
    )
    send_single = mocker.patch(
        "telegram_auto_poster.bot.commands.send_media_to_telegram",
        new=mocker.AsyncMock(),
    )
    mock_storage = mocker.patch("telegram_auto_poster.bot.commands.storage")
    mock_storage.get_submission_metadata = mocker.AsyncMock(return_value=None)
    mock_storage.delete_file = mocker.AsyncMock()
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.record_approved = mocker.AsyncMock()
    mock_stats.record_batch_sent = mocker.AsyncMock()
    mock_stats.record_post_published = mocker.AsyncMock()
    mock_stats.record_error = mocker.AsyncMock()
    mocker.patch.object(commands.db, "decrement_batch_count", new=mocker.AsyncMock())

    update, context = mock_bot_and_context
    await commands.send_batch_command(update, context)

    # First 10 photos via send_media_group; 11th photo + 1 PDF document via send_media_to_telegram
    context.bot.send_media_group.assert_awaited_once()
    assert len(context.bot.send_media_group.await_args.kwargs["media"]) == 10
    assert send_single.await_count == 2


@pytest.mark.asyncio
async def test_prepare_batch_media_items_cleans_up_on_mid_failure(
    tmp_path, mocker: MockerFixture, commands
):
    first = tmp_path / "first.jpg"
    first.write_bytes(b"img")
    mocker.patch(
        "telegram_auto_poster.bot.commands.download_from_minio",
        side_effect=[(str(first), "image/jpeg"), RuntimeError("minio boom")],
    )
    mocker.patch(
        "telegram_auto_poster.bot.commands.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )

    with pytest.raises(RuntimeError, match="minio boom"):
        await commands._prepare_batch_media_items(
            ["photos/first.jpg", "photos/second.jpg"]
        )

    # First downloaded file must be closed and removed so no FD/temp file leaks
    assert not first.exists()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "report, expected",
    [
        ("report", "report"),
        ("", "Статистика недоступна."),
    ],
)
async def test_stats_command(mocker: MockerFixture, commands, report, expected):
    """Test the stats command with different report outputs."""
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.generate_stats_report = mocker.AsyncMock(return_value=report)

    await commands.stats_command(update, context)

    mock_stats.generate_stats_report.assert_awaited_once()
    update.message.reply_text.assert_awaited_once_with(expected, parse_mode="HTML")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "response, expected",
    [
        ("reset", "reset"),
        ("", "Ежедневная статистика сброшена."),
    ],
)
async def test_reset_stats_command(mocker: MockerFixture, commands, response, expected):
    """Test the reset_stats command responses."""
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    context.args = ["confirm"]
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.reset_daily_stats = mocker.AsyncMock(return_value=response)

    await commands.reset_stats_command(update, context)

    mock_stats.reset_daily_stats.assert_awaited_once()
    update.message.reply_text.assert_awaited_once_with(expected)


@pytest.mark.asyncio
async def test_save_stats_command(mocker: MockerFixture, commands):
    """Test the save_stats command."""
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.force_save = mocker.AsyncMock()

    await commands.save_stats_command(update, context)

    mock_stats.force_save.assert_awaited_once()
    update.message.reply_text.assert_awaited_once_with("Статистика сохранена!")


@pytest.mark.asyncio
async def test_stats_command_handles_exception(mocker: MockerFixture, commands):
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.generate_stats_report = mocker.AsyncMock(side_effect=Exception("boom"))

    await commands.stats_command(update, context)

    update.message.reply_text.assert_awaited_once_with(
        "Извините, произошла ошибка при формировании отчёта статистики."
    )


@pytest.mark.asyncio
async def test_reset_stats_command_handles_exception(mocker: MockerFixture, commands):
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    context.args = ["confirm"]
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.reset_daily_stats = mocker.AsyncMock(side_effect=Exception("boom"))

    await commands.reset_stats_command(update, context)

    update.message.reply_text.assert_awaited_once_with(
        "Извините, произошла ошибка при сбросе статистики."
    )


@pytest.mark.asyncio
async def test_save_stats_command_handles_exception(mocker: MockerFixture, commands):
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = mocker.MagicMock()
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mock_stats = mocker.patch.object(commands, "stats")
    mock_stats.force_save = mocker.AsyncMock(side_effect=Exception("boom"))

    await commands.save_stats_command(update, context)

    update.message.reply_text.assert_awaited_once_with(
        "Извините, произошла ошибка при сохранении статистики."
    )


@pytest.mark.asyncio
async def test_ok_command_extracts_reply_path_and_publishes_after_validation(
    tmp_path, mocker: MockerFixture, commands
):
    temp_file = tmp_path / "processed_photo_1.jpg"
    temp_file.write_bytes(b"jpg")
    reply_msg = SimpleNamespace(
        caption=f"New suggestion in bot\nNew post found\n{PHOTOS_PATH}/processed_photo_1.jpg",
        text=None,
    )
    msg = SimpleNamespace(
        message_id=999,
        reply_to_message=reply_msg,
        reply_text=mocker.AsyncMock(),
    )
    update = SimpleNamespace(effective_user=SimpleNamespace(id=1), message=msg)
    context = SimpleNamespace(
        bot=SimpleNamespace(),
        bot_data={"target_channel_ids": ["@chan"], "prompt_target_channel": False},
        args=[],
    )
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    download = mocker.patch.object(
        commands,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=(str(temp_file), "image/jpeg")),
    )
    send_media = mocker.patch.object(
        commands, "send_media_to_telegram", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands, "_add_media_hash", new=mocker.AsyncMock())
    delete = mocker.patch.object(
        commands.storage, "delete_file", new=mocker.AsyncMock(return_value=True)
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata",
        new=mocker.AsyncMock(return_value={"source": "@src"}),
    )
    record_approved = mocker.patch.object(
        commands.stats, "record_approved", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands.stats, "record_post_published", new=mocker.AsyncMock())

    await commands.ok_command(update, context)

    download.assert_awaited_once_with(
        f"{PHOTOS_PATH}/processed_photo_1.jpg", BUCKET_MAIN
    )
    send_media.assert_awaited_once_with(
        context.bot,
        ["@chan"],
        str(temp_file),
        caption=None,
        supports_streaming=False,
    )
    delete.assert_awaited_once_with(f"{PHOTOS_PATH}/processed_photo_1.jpg", BUCKET_MAIN)
    record_approved.assert_awaited_once_with(
        "photo", filename="processed_photo_1.jpg", source="@src"
    )
    msg.reply_text.assert_awaited_once_with("Post approved!")

    # Empty paths reply uses i18n without UnboundLocalError
    empty_msg = SimpleNamespace(
        message_id=1000,
        reply_to_message=SimpleNamespace(caption="no path here", text=None),
        reply_text=mocker.AsyncMock(),
    )
    await commands.ok_command(
        SimpleNamespace(effective_user=SimpleNamespace(id=1), message=empty_msg),
        context,
    )
    empty_msg.reply_text.assert_awaited_once()


@pytest.mark.asyncio
async def test_send_luba_command_guards_config_and_uses_bucket_main(
    tmp_path, mocker: MockerFixture, commands
):
    msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    update = SimpleNamespace(effective_user=SimpleNamespace(id=1), message=msg)
    mocker.patch.object(commands, "check_admin_rights", return_value=True)

    # Missing luba_chat
    await commands.send_luba_command(
        update, SimpleNamespace(bot=SimpleNamespace(), bot_data={})
    )
    msg.reply_text.assert_awaited_once_with("Luba chat is not configured.")

    # Configured luba_chat with video and None mime_type
    msg.reply_text.reset_mock()
    video_file = tmp_path / "clip.mp4"
    video_file.write_bytes(b"mp4")
    mocker.patch.object(
        commands.storage,
        "list_files",
        new=mocker.AsyncMock(return_value=[f"{DOWNLOADS_PATH}/clip.mp4"]),
    )
    download = mocker.patch.object(
        commands,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=(str(video_file), None)),
    )
    send_media = mocker.patch.object(
        commands, "send_media_to_telegram", new=mocker.AsyncMock()
    )
    mocker.patch(
        "telegram_auto_poster.bot.commands.asyncio.sleep", new=mocker.AsyncMock()
    )

    ctx = SimpleNamespace(bot=SimpleNamespace(), bot_data={"luba_chat": "@luba"})
    await commands.send_luba_command(update, ctx)

    download.assert_awaited_once_with(f"{DOWNLOADS_PATH}/clip.mp4", BUCKET_MAIN)
    send_media.assert_awaited_once_with(
        ctx.bot, "@luba", str(video_file), caption=None, supports_streaming=True
    )
    msg.reply_text.assert_awaited_once_with("Sent 1 files to Luba.")


@pytest.mark.asyncio
async def test_delete_batch_command_replies_to_effective_message_when_empty(
    mocker: MockerFixture, commands
):
    msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    update = SimpleNamespace(effective_user=SimpleNamespace(id=1), message=msg)
    bot = SimpleNamespace(send_message=mocker.AsyncMock())
    context = SimpleNamespace(bot=bot, bot_data={"chat_id": 999})
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mocker.patch.object(
        commands.storage, "list_files", new=mocker.AsyncMock(return_value=[])
    )

    await commands.delete_batch_command(update, context)

    msg.reply_text.assert_awaited_once_with("В пакете нет файлов для удаления.")
    bot.send_message.assert_not_awaited()


@pytest.mark.asyncio
async def test_post_scheduled_media_job_uses_correct_path(
    mocker: MockerFixture, commands
):
    """Ensure scheduled media job uses full stored paths, notifies submitter, and removes idempotently."""
    scheduled_path = f"{SCHEDULED_PATH}/foo.jpg"
    mocker.patch.object(commands, "get_due_posts", return_value=[(scheduled_path, 0)])
    mocker.patch.object(
        commands,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=("/tmp/foo.jpg", None)),
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata",
        new=mocker.AsyncMock(
            return_value={
                "user_id": 77,
                "message_id": 12,
                "notified": False,
                "source": "@u",
            }
        ),
    )
    send_media = mocker.patch.object(
        commands, "send_media_to_telegram", new=mocker.AsyncMock()
    )
    notify = mocker.patch.object(commands, "notify_user", new=mocker.AsyncMock())
    mark_notified = mocker.patch.object(
        commands.storage, "mark_notified", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands.storage, "delete_file", new=mocker.AsyncMock())
    mocker.patch.object(commands.db, "remove_scheduled_post")

    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"target_channel_ids": [1]}
    )

    await commands.post_scheduled_media_job(context)

    commands.download_from_minio.assert_awaited_once_with(
        scheduled_path, commands.BUCKET_MAIN
    )
    assert (
        send_media.await_args.kwargs["caption"]
        == commands.CONFIG.branding.suggestion_caption
    )
    notify.assert_awaited_once()
    mark_notified.assert_awaited_once_with(scheduled_path)
    commands.storage.delete_file.assert_awaited_once_with(
        scheduled_path, commands.BUCKET_MAIN
    )
    commands.db.remove_scheduled_post.assert_called_once_with(scheduled_path)


@pytest.mark.asyncio
async def test_post_scheduled_media_job_removes_even_if_delete_fails(
    mocker: MockerFixture, commands
):
    """Prevent infinite reposting when MinIO deletion fails after delivery."""
    scheduled_path = f"{SCHEDULED_PATH}/bar.jpg"
    mocker.patch.object(commands, "get_due_posts", return_value=[(scheduled_path, 0)])
    mocker.patch.object(
        commands,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=("/tmp/bar.jpg", None)),
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )
    mocker.patch.object(commands, "send_media_to_telegram", new=mocker.AsyncMock())
    mocker.patch.object(
        commands.storage,
        "delete_file",
        new=mocker.AsyncMock(side_effect=RuntimeError("minio down")),
    )
    remove = mocker.patch.object(commands.db, "remove_scheduled_post")

    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"target_channel_ids": ["@ch"]}
    )
    await commands.post_scheduled_media_job(context)

    remove.assert_called_once_with(scheduled_path)


@pytest.mark.asyncio
async def test_schedule_command_converts_timezone_and_uses_move_file(
    mocker: MockerFixture, commands
):
    mocker.patch.object(commands.CONFIG, "timezone", "Europe/Moscow", create=True)
    # Also ensure timezone module sees Europe/Moscow via get_config
    import telegram_auto_poster.config as config_mod

    cfg = config_mod.get_config()
    mocker.patch.object(cfg, "timezone", "Europe/Moscow")

    reply = SimpleNamespace(
        caption=f"New suggestion in bot\nNew post found\n{PHOTOS_PATH}/foo.jpg",
        text=None,
    )
    message = SimpleNamespace(
        text="/schedule 2024-01-02 03:04",
        reply_to_message=reply,
        reply_text=mocker.AsyncMock(),
    )
    update = SimpleNamespace(effective_user=SimpleNamespace(id=1), message=message)
    context = SimpleNamespace(args=["2024-01-02", "03:04"])
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    add_hash = mocker.patch.object(commands, "_add_media_hash", new=mocker.AsyncMock())
    move_file = mocker.patch.object(
        commands.storage, "move_file", new=mocker.AsyncMock(return_value=True)
    )
    add_post = mocker.patch.object(commands.db, "add_scheduled_post")

    await commands.schedule_command(update, context)

    expected_ts = int(
        datetime.datetime(2024, 1, 2, 0, 4, tzinfo=commands.UTC).timestamp()
    )
    add_hash.assert_awaited_once()
    move_file.assert_awaited_once_with(
        f"{PHOTOS_PATH}/foo.jpg", f"{SCHEDULED_PATH}/foo.jpg", bucket_name=BUCKET_MAIN
    )
    add_post.assert_called_once_with(expected_ts, f"{SCHEDULED_PATH}/foo.jpg")
    message.reply_text.assert_awaited()


@pytest.mark.asyncio
async def test_schedule_command_handles_none_message(mocker: MockerFixture, commands):
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=1),
        message=None,
        effective_message=None,
    )
    context = SimpleNamespace(args=["2024-01-02", "03:04"])
    await commands.schedule_command(update, context)


@pytest.mark.asyncio
async def test_sch_command_uses_preview(mocker: MockerFixture, commands):
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=1),
        effective_chat=SimpleNamespace(id=99),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={})
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mocker.patch.object(
        commands.db, "get_scheduled_posts", return_value=[("p1.jpg", 0)]
    )
    preview = mocker.patch.object(
        commands, "send_schedule_preview", new=mocker.AsyncMock()
    )

    await commands.sch_command(update, context)

    preview.assert_awaited_once_with(
        context.bot, 99, "p1.jpg", 0, None, False, total=1, scheduled_ts=0
    )


@pytest.mark.asyncio
async def test_batch_command_uses_preview(mocker: MockerFixture, commands):
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=1),
        effective_chat=SimpleNamespace(id=99),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    context = SimpleNamespace(bot=SimpleNamespace(), bot_data={})
    mocker.patch.object(commands, "check_admin_rights", return_value=True)
    mocker.patch.object(
        commands, "list_batch_files", new=mocker.AsyncMock(return_value=["p1.jpg"])
    )
    preview = mocker.patch.object(
        commands, "send_batch_preview", new=mocker.AsyncMock()
    )

    await commands.batch_command(update, context)

    preview.assert_awaited_once_with(context.bot, 99, "p1.jpg", 0, None, False, total=1)


@pytest.mark.asyncio
async def test_send_schedule_preview_builds_markup(tmp_path, mocker: MockerFixture):
    from telegram_auto_poster.bot.callbacks import send_schedule_preview

    temp_file = tmp_path / "t.jpg"
    temp_file.write_bytes(b"data")

    mocker.patch(
        "telegram_auto_poster.bot.callbacks.download_from_minio",
        return_value=(str(temp_file), None),
    )
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"source": "cool_memes"}),
    )
    msg = SimpleNamespace()
    send_media = mocker.AsyncMock(return_value=msg)
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.send_media_to_telegram", send_media
    )

    bot = SimpleNamespace()
    await send_schedule_preview(
        bot, 1, "photos/a.jpg", 2, total=5, scheduled_ts=1700000000
    )

    send_media.assert_awaited_once()
    kwargs = send_media.await_args.kwargs
    assert "3 / 5" in kwargs["caption"]
    assert "@cool_memes" in kwargs["caption"]
    assert kwargs["caption"].endswith("photos/a.jpg")
    markup = kwargs["reply_markup"]
    nav_callbacks = [b.callback_data for b in markup.inline_keyboard[0]]
    assert nav_callbacks == ["/sch_prev:2", "/noop", "/sch_next:2"]
    action_callbacks = [b.callback_data for b in markup.inline_keyboard[1]]
    assert action_callbacks == ["/sch_push:2", "/sch_resched:2", "/sch_unschedule:2"]


@pytest.mark.asyncio
async def test_prepare_batch_media_items_uses_bulk_metadata_and_concurrent_downloads(
    tmp_path, mocker: MockerFixture, commands
):
    f1 = tmp_path / "batch_one.jpg"
    f2 = tmp_path / "batch_two.mp4"
    f1.write_bytes(b"img")
    f2.write_bytes(b"vid")

    bulk_mock = mocker.patch.object(
        commands.storage,
        "get_submission_metadata_bulk",
        new=mocker.AsyncMock(return_value=[{"source": "@s1"}, {"source": "@s2"}]),
    )
    both_started = asyncio.Event()
    started = 0

    async def _download(path, _bucket):
        nonlocal started
        started += 1
        if started == 2:
            both_started.set()
        await asyncio.wait_for(both_started.wait(), timeout=1.0)
        if path.endswith("batch_one.jpg"):
            await asyncio.sleep(0.02)
            return str(f1), "image/jpeg"
        return str(f2), "video/mp4"

    mocker.patch.object(commands, "download_from_minio", side_effect=_download)

    items = await commands._prepare_batch_media_items(
        ["photos/batch_one.jpg", "videos/batch_two.mp4"]
    )
    try:
        bulk_mock.assert_awaited_once_with(["batch_one.jpg", "batch_two.mp4"])
        assert [it["base_name"] for it in items] == ["batch_one.jpg", "batch_two.mp4"]
        assert items[0]["user_metadata"] == {"source": "@s1"}
        assert items[1]["user_metadata"] == {"source": "@s2"}
    finally:
        commands._cleanup_prepared_batch_items(items)


@pytest.mark.asyncio
async def test_send_batch_to_channels_reuses_file_ids_across_target_channels(
    tmp_path, mocker: MockerFixture, commands
):
    # 1. Single-item batch reuses file_id across channels
    single_file = tmp_path / "single.jpg"
    single_file.write_bytes(b"img")
    mocker.patch.object(
        commands,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=(str(single_file), "image/jpeg")),
    )
    send_single = mocker.patch.object(
        commands,
        "send_media_to_telegram",
        new=mocker.AsyncMock(
            return_value=SimpleNamespace(
                photo=[SimpleNamespace(file_id="batch_single_fid")]
            )
        ),
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata_bulk",
        new=mocker.AsyncMock(return_value=[None]),
    )
    mocker.patch.object(commands.storage, "delete_file", new=mocker.AsyncMock())
    mocker.patch.object(commands.db, "decrement_batch_count", new=mocker.AsyncMock())
    mocker.patch.object(commands.stats, "record_post_published", new=mocker.AsyncMock())
    mocker.patch.object(commands.stats, "record_approved", new=mocker.AsyncMock())
    mocker.patch.object(commands.stats, "record_batch_sent", new=mocker.AsyncMock())

    ctx = SimpleNamespace(bot=SimpleNamespace(send_media_group=mocker.AsyncMock()))
    await commands.send_batch_to_channels(
        ctx, ["@ch1", "@ch2"], batch_files=["photos/batch_single.jpg"]
    )

    assert send_single.await_count == 2
    assert "file_id" not in send_single.await_args_list[0].kwargs
    assert send_single.await_args_list[1].kwargs["file_id"] == "batch_single_fid"

    # 2. Multi-item batch reuses media group file_ids on second channel
    p1 = tmp_path / "g1.jpg"
    p2 = tmp_path / "g2.mp4"
    p1.write_bytes(b"1")
    p2.write_bytes(b"2")
    mocker.patch.object(
        commands,
        "download_from_minio",
        side_effect=[(str(p1), "image/jpeg"), (str(p2), "video/mp4")],
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata_bulk",
        new=mocker.AsyncMock(return_value=[None, None]),
    )
    ctx.bot.send_media_group = mocker.AsyncMock(
        return_value=(
            SimpleNamespace(photo=[SimpleNamespace(file_id="grp_fid_1")]),
            SimpleNamespace(video=SimpleNamespace(file_id="grp_fid_2")),
        )
    )

    await commands.send_batch_to_channels(
        ctx,
        ["@ch1", "@ch2"],
        batch_files=["photos/batch_g1.jpg", "videos/batch_g2.mp4"],
    )

    assert ctx.bot.send_media_group.await_count == 2
    second_group = ctx.bot.send_media_group.await_args_list[1].kwargs["media"]
    assert second_group[0].media == "grp_fid_1"
    assert second_group[1].media == "grp_fid_2"


@pytest.mark.asyncio
async def test_post_scheduled_media_job_reuses_file_id_across_target_channels(
    tmp_path, mocker: MockerFixture, commands
):
    scheduled_path = f"{SCHEDULED_PATH}/clip.mp4"
    video_file = tmp_path / "clip.mp4"
    video_file.write_bytes(b"mp4")

    mocker.patch.object(
        commands, "_maybe_run_periodic_maintenance", new=mocker.AsyncMock()
    )
    mocker.patch.object(commands, "is_schedule_paused", return_value=False)
    mocker.patch.object(commands, "get_due_posts", return_value=[(scheduled_path, 0)])
    mocker.patch.object(
        commands,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=(str(video_file), "video/mp4")),
    )
    mocker.patch.object(
        commands.storage,
        "get_submission_metadata_bulk",
        new=mocker.AsyncMock(return_value=[None]),
    )
    send_media = mocker.patch.object(
        commands,
        "send_media_to_telegram",
        new=mocker.AsyncMock(
            return_value=SimpleNamespace(
                video=SimpleNamespace(file_id="sched_video_fid")
            )
        ),
    )
    mocker.patch.object(commands.storage, "delete_file", new=mocker.AsyncMock())
    mocker.patch.object(commands.db, "remove_scheduled_post")
    mocker.patch.object(commands.stats, "record_post_published", new=mocker.AsyncMock())
    mocker.patch.object(commands.stats, "record_approved", new=mocker.AsyncMock())
    mocker.patch.object(commands, "_maybe_send_low_queue_alert", new=mocker.AsyncMock())

    context = SimpleNamespace(
        bot=SimpleNamespace(), bot_data={"target_channel_ids": ["@ch1", "@ch2"]}
    )
    await commands.post_scheduled_media_job(context)

    assert send_media.await_count == 2
    assert "file_id" not in send_media.await_args_list[0].kwargs
    assert send_media.await_args_list[1].kwargs["file_id"] == "sched_video_fid"
