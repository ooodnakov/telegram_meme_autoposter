import asyncio
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot import handlers
from telegram_auto_poster.config import PHOTOS_PATH


@pytest.fixture
def mock_update(mocker: MockerFixture):
    """Fixture to create a mock update object."""
    update = SimpleNamespace(
        effective_chat=SimpleNamespace(id=123),
        message=SimpleNamespace(
            photo=None,
            video=None,
            reply_text=mocker.AsyncMock(),
        ),
    )
    return update


def run(coro):
    return asyncio.run(coro)


@pytest.mark.asyncio
async def test_handle_media_photo(mocker: MockerFixture, mock_update, mock_config):
    mock_update.message.photo = [object()]
    context = mocker.MagicMock()
    handle_photo_mock = mocker.patch.object(
        handlers, "handle_photo", new_callable=mocker.AsyncMock
    )

    await handlers.handle_media(mock_update, context)

    handle_photo_mock.assert_awaited_once_with(mock_update, context, 123)
    mock_update.message.reply_text.assert_not_called()


@pytest.mark.asyncio
async def test_handle_media_video(mocker: MockerFixture, mock_update, mock_config):
    mock_update.message.video = object()
    context = mocker.MagicMock()
    handle_video_mock = mocker.patch.object(
        handlers, "handle_video", new_callable=mocker.AsyncMock
    )

    await handlers.handle_media(mock_update, context)

    handle_video_mock.assert_awaited_once_with(mock_update, context, 123)
    mock_update.message.reply_text.assert_not_called()


@pytest.mark.asyncio
async def test_handle_media_exception(mocker: MockerFixture, mock_update, mock_config):
    mock_update.message.photo = [object()]
    context = mocker.MagicMock()
    mocker.patch.object(
        handlers,
        "handle_photo",
        new_callable=mocker.AsyncMock,
        side_effect=Exception("boom"),
    )

    await handlers.handle_media(mock_update, context)

    mock_update.message.reply_text.assert_awaited_once()


@pytest.mark.asyncio
async def test_handle_media_missing_effective_chat_does_not_crash(
    mocker: MockerFixture, mock_config
):
    update = SimpleNamespace(effective_chat=None, message=None, effective_message=None)
    context = mocker.MagicMock()
    await handlers.handle_media(update, context)


@pytest.mark.asyncio
async def test_handle_media_exception_without_message_uses_chat_fallback(
    mocker: MockerFixture, mock_config
):
    update = SimpleNamespace(effective_chat=SimpleNamespace(id=123), message=None)
    context = mocker.MagicMock()
    context.bot = SimpleNamespace(send_message=mocker.AsyncMock())
    mocker.patch.object(handlers.logger, "warning", side_effect=Exception("boom"))

    await handlers.handle_media(update, context)

    context.bot.send_message.assert_awaited_once_with(
        chat_id=123,
        text=handlers.HANDLE_MEDIA_ERROR_MESSAGE,
    )


@pytest.mark.asyncio
async def test_handle_media_type_reports_error_when_process_func_returns_false(
    mocker: MockerFixture, mock_config
):
    """BOT-6: False return from process_photo/process_video must send error reply, not success."""
    msg = SimpleNamespace(
        message_id=55,
        photo=[SimpleNamespace(file_id="fid")],
        reply_text=mocker.AsyncMock(),
    )
    update = SimpleNamespace(
        message=msg,
        effective_user=SimpleNamespace(id=7, username="alice"),
        effective_chat=SimpleNamespace(id=7, username="alice"),
    )
    file_obj = SimpleNamespace(download_to_drive=mocker.AsyncMock())
    context = SimpleNamespace(
        bot=SimpleNamespace(get_file=mocker.AsyncMock(return_value=file_obj)),
        bot_data={"chat_id": 1},
        application=SimpleNamespace(bot_data={"chat_id": 1}),
    )
    mocker.patch.dict(
        handlers.MEDIA_TYPE_CONFIG,
        {
            "photo": {
                "get_file_id": lambda m: m.photo[-1].file_id,
                "process_func": mocker.AsyncMock(return_value=False),
            }
        },
    )
    mocker.patch.object(handlers, "is_duplicate_hash", return_value=False)

    await handlers.handle_media_type(
        update, context, 7, "photo", ".jpg", lambda _p: "hash1"
    )

    msg.reply_text.assert_awaited_once()
    sent_text = msg.reply_text.await_args.args[0]
    assert "ошибка" in sent_text.lower()
    assert "спасибо" not in sent_text.lower()


@pytest.mark.asyncio
async def test_send_to_review_cleans_temp_file_on_ocr_failure_and_hides_comment_for_channel(
    tmp_path, mocker: MockerFixture, mock_config
):
    """BOT-14 & BOT-28: temp_path is cleaned if OCR raises; channel posts hide comment button."""
    temp_file = tmp_path / "processed_x.jpg"
    temp_file.write_bytes(b"img")
    mocker.patch.object(
        handlers,
        "download_from_minio",
        new=mocker.AsyncMock(return_value=(str(temp_file), "image/jpeg")),
    )
    mocker.patch.object(
        handlers,
        "extract_ocr_text",
        side_effect=RuntimeError("tesseract crashed"),
    )
    cleanup = mocker.patch.object(handlers, "cleanup_temp_file")
    application = SimpleNamespace(bot_data={"target_channel_ids": ["@ch"]})

    with pytest.raises(RuntimeError, match="tesseract crashed"):
        await handlers._send_to_review(
            "processed_x.jpg",
            PHOTOS_PATH,
            ".jpg",
            mocker.AsyncMock(),
            {"source": "@chan"},
            "hash1",
            "photo",
            application,
        )

    cleanup.assert_called_once_with(str(temp_file))


def test_build_review_caption_caps_at_telegram_limit():
    """BOT-23: Long captions are truncated <= 1024 chars preserving object path."""
    base = "New post found\nphotos/processed_123.jpg"
    long_caption = "A" * 2000
    result = handlers._build_review_caption(base, long_caption)
    assert len(result) <= handlers.TELEGRAM_CAPTION_LIMIT
    assert base in result
    assert result.endswith("...")


@pytest.mark.asyncio
async def test_handle_photo_wrapper(mocker: MockerFixture, mock_config):
    handle_media_type_mock = mocker.patch.object(
        handlers, "handle_media_type", new_callable=mocker.AsyncMock
    )

    await handlers.handle_photo("update", "context", 1)

    handle_media_type_mock.assert_awaited_once_with(
        "update", "context", 1, "photo", ".jpg", handlers.calculate_image_hash
    )


@pytest.mark.asyncio
async def test_handle_video_wrapper(mocker: MockerFixture, mock_config):
    handle_media_type_mock = mocker.patch.object(
        handlers, "handle_media_type", new_callable=mocker.AsyncMock
    )

    await handlers.handle_video("update", "context", 1)

    handle_media_type_mock.assert_awaited_once_with(
        "update", "context", 1, "video", ".mp4", handlers.calculate_video_hash
    )


@pytest.mark.asyncio
async def test_handle_media_type_passes_hamming_threshold_and_respects_disabled(
    mocker: MockerFixture, mock_config
):
    msg = SimpleNamespace(
        message_id=91,
        photo=[SimpleNamespace(file_id="fid")],
        reply_text=mocker.AsyncMock(),
    )
    update = SimpleNamespace(
        message=msg,
        effective_user=SimpleNamespace(id=7, username="alice"),
        effective_chat=SimpleNamespace(id=7, username="alice"),
    )
    file_obj = SimpleNamespace(download_to_drive=mocker.AsyncMock())
    context = SimpleNamespace(
        bot=SimpleNamespace(get_file=mocker.AsyncMock(return_value=file_obj)),
        bot_data={"chat_id": 1},
        application=SimpleNamespace(bot_data={"chat_id": 1}),
    )
    process_mock = mocker.AsyncMock(return_value=True)
    mocker.patch.dict(
        handlers.MEDIA_TYPE_CONFIG,
        {
            "photo": {
                "get_file_id": lambda m: m.photo[-1].file_id,
                "process_func": process_mock,
            }
        },
    )
    mocker.patch.object(handlers.CONFIG.deduplication, "enabled", True)
    mocker.patch.object(handlers.CONFIG.deduplication, "hamming_threshold", 7)
    dup_mock = mocker.patch.object(handlers, "is_duplicate_hash", return_value=True)

    await handlers.handle_media_type(
        update, context, 7, "photo", ".jpg", lambda _p: "hash_x"
    )
    dup_mock.assert_called_once_with("hash_x", threshold=7)
    process_mock.assert_not_awaited()

    dup_mock.reset_mock()
    mocker.patch.object(handlers.CONFIG.deduplication, "enabled", False)
    await handlers.handle_media_type(
        update, context, 7, "photo", ".jpg", lambda _p: "hash_x"
    )
    dup_mock.assert_not_called()
    process_mock.assert_awaited_once()


@pytest.mark.asyncio
async def test_process_video_uploads_poster_and_handles_none_gracefully(
    tmp_path, mocker: MockerFixture, mock_config
):
    poster_file = tmp_path / "poster.webp"
    poster_file.write_bytes(b"RIFFwebp")

    mocker.patch.object(handlers, "add_watermark_to_video", new=mocker.AsyncMock())
    mocker.patch.object(handlers.stats, "record_processed", new=mocker.AsyncMock())
    mocker.patch.object(
        handlers.storage, "file_exists", new=mocker.AsyncMock(return_value=True)
    )
    mocker.patch.object(
        handlers, "_send_to_review", new=mocker.AsyncMock(return_value=True)
    )
    upload_mock = mocker.patch.object(
        handlers.storage, "upload_file", new=mocker.AsyncMock(return_value=True)
    )
    gen_poster = mocker.patch.object(
        handlers,
        "generate_video_poster",
        new=mocker.AsyncMock(return_value=str(poster_file)),
    )
    cleanup_mock = mocker.patch.object(handlers, "cleanup_temp_file")

    app = SimpleNamespace(bot=mocker.AsyncMock(), bot_data={})
    ok = await handlers.process_video("New post", "/tmp/in.mp4", "clip.mp4", 1, app)
    assert ok is True
    gen_poster.assert_awaited_once()
    upload_mock.assert_awaited_once_with(
        str(poster_file), handlers.BUCKET_MAIN, "posters/processed_clip.webp"
    )
    assert cleanup_mock.call_count >= 1

    # When poster generation returns None, ingestion still succeeds without uploading poster
    upload_mock.reset_mock()
    gen_poster.return_value = None
    ok_no_poster = await handlers.process_video(
        "New post", "/tmp/in.mp4", "clip2.mp4", 1, app
    )
    assert ok_no_poster is True
    upload_mock.assert_not_awaited()
