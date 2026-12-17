import asyncio
from types import SimpleNamespace

import pytest
from telegram import InputMediaPhoto, InputMediaVideo
from telegram_auto_poster.bot.handlers import process_media_group
from telegram_auto_poster.config import PHOTOS_PATH, VIDEOS_PATH


@pytest.mark.asyncio
async def test_process_media_group(mocker, tmp_path):
    application = SimpleNamespace(bot=mocker.AsyncMock(), bot_data={})
    send_media_group_mock = application.bot.send_media_group
    send_media_group_mock.return_value = [
        SimpleNamespace(chat_id=1, message_id=10),
        SimpleNamespace(chat_id=1, message_id=11),
    ]
    application.bot.send_message.return_value = SimpleNamespace(
        chat_id=1, message_id=99
    )

    wm_photo = mocker.patch(
        "telegram_auto_poster.bot.handlers.add_watermark_to_image",
        new_callable=mocker.AsyncMock,
    )
    wm_video = mocker.patch(
        "telegram_auto_poster.bot.handlers.add_watermark_to_video",
        new_callable=mocker.AsyncMock,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.stats.record_processed",
        new_callable=mocker.AsyncMock,
    )
    storage_mock = mocker.patch(
        "telegram_auto_poster.bot.handlers.storage.store_review_message",
        new_callable=mocker.AsyncMock,
    )

    photo_processed = tmp_path / "processed_photo.jpg"
    photo_processed.touch()
    video_processed = tmp_path / "processed_video.mp4"
    video_processed.touch()

    mocker.patch(
        "telegram_auto_poster.bot.handlers.download_from_minio",
        new_callable=mocker.AsyncMock,
        side_effect=[(str(photo_processed), None), (str(video_processed), None)],
    )

    files = [
        ("photo1.jpg", "photo1.jpg", "photo"),
        ("video1.mp4", "video1.mp4", "video"),
    ]

    result = await process_media_group(
        "caption",
        files,
        "chat",
        application,
        user_metadata={"source": "@channel"},
        media_hashes={"photo1.jpg": "h1", "video1.mp4": "h2"},
    )

    assert result is True
    assert wm_photo.await_args.kwargs["media_hash"] == "h1"
    assert wm_video.await_args.kwargs["media_hash"] == "h2"
    send_media_group_mock.assert_awaited_once()
    args, kwargs = send_media_group_mock.await_args
    media = args[1] if len(args) > 1 else kwargs["media"]
    assert len(media) == 2
    assert isinstance(media[0], InputMediaPhoto)
    assert isinstance(media[1], InputMediaVideo)

    # BOT-13: stores summary message ID on full object paths (not bare basename / album IDs)
    assert storage_mock.await_count == 2
    storage_mock.assert_any_await(f"{PHOTOS_PATH}/processed_photo1.jpg", 1, 99)
    storage_mock.assert_any_await(f"{VIDEOS_PATH}/processed_video1.mp4", 1, 99)

    # BOT-28: channel post without user_id must not include comment button
    markup = application.bot.send_message.await_args.kwargs["reply_markup"]
    all_callbacks = [b.callback_data for row in markup.inline_keyboard for b in row]
    assert not any(cb.startswith("/comment") for cb in all_callbacks)


@pytest.mark.asyncio
async def test_process_media_group_single_item_uses_send_photo(mocker, tmp_path):
    """BOT-12: 1-item chunk must call send_photo instead of send_media_group."""
    application = SimpleNamespace(bot=mocker.AsyncMock(), bot_data={})
    application.bot.send_message.return_value = SimpleNamespace(
        chat_id=1, message_id=50
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.add_watermark_to_image",
        new_callable=mocker.AsyncMock,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.stats.record_processed",
        new_callable=mocker.AsyncMock,
    )
    store_review = mocker.patch(
        "telegram_auto_poster.bot.handlers.storage.store_review_message",
        new_callable=mocker.AsyncMock,
    )
    photo_processed = tmp_path / "processed_single.jpg"
    photo_processed.write_bytes(b"img")
    mocker.patch(
        "telegram_auto_poster.bot.handlers.download_from_minio",
        new_callable=mocker.AsyncMock,
        return_value=(str(photo_processed), None),
    )

    ok = await process_media_group(
        "caption",
        [("single.jpg", "single.jpg", "photo")],
        "chat",
        application,
    )

    assert ok is True
    application.bot.send_media_group.assert_not_awaited()
    application.bot.send_photo.assert_awaited_once()
    store_review.assert_awaited_once_with(f"{PHOTOS_PATH}/processed_single.jpg", 1, 50)


@pytest.mark.asyncio
async def test_process_media_group_parallel_direct_local_preserves_order(
    mocker, tmp_path
):
    """Items watermark concurrently, preserve original order, skip MinIO download, and clean up temp files."""
    application = SimpleNamespace(bot=mocker.AsyncMock(), bot_data={})
    application.bot.send_media_group.return_value = []
    application.bot.send_message.return_value = SimpleNamespace(
        chat_id=1, message_id=77
    )

    out_files = {
        "a.jpg": tmp_path / "out_a.jpg",
        "b.jpg": tmp_path / "out_b.jpg",
        "c.mp4": tmp_path / "out_c.mp4",
    }
    for name, path in out_files.items():
        path.write_bytes(name.encode("utf-8"))

    active = 0
    max_active = 0
    second_started = asyncio.Event()

    async def fake_wm_photo(input_path, processed_name, **kwargs):
        nonlocal active, max_active
        assert kwargs.get("keep_output") is True
        active += 1
        max_active = max(max_active, active)
        if input_path == "a.jpg":
            # Wait for another item to run concurrently so a.jpg finishes AFTER b.jpg
            await asyncio.wait_for(second_started.wait(), timeout=1.0)
            await asyncio.sleep(0.01)
        else:
            second_started.set()
        active -= 1
        return str(out_files[input_path])

    async def fake_wm_video(input_path, processed_name, **kwargs):
        nonlocal active, max_active
        assert kwargs.get("keep_output") is True
        active += 1
        max_active = max(max_active, active)
        second_started.set()
        active -= 1
        return str(out_files[input_path])

    mocker.patch(
        "telegram_auto_poster.bot.handlers.add_watermark_to_image",
        side_effect=fake_wm_photo,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.add_watermark_to_video",
        side_effect=fake_wm_video,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers._upload_video_poster",
        new_callable=mocker.AsyncMock,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.stats.record_processed",
        new_callable=mocker.AsyncMock,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.storage.store_review_message",
        new_callable=mocker.AsyncMock,
    )
    download_mock = mocker.patch(
        "telegram_auto_poster.bot.handlers.download_from_minio",
        new_callable=mocker.AsyncMock,
    )

    files = [
        ("a.jpg", "a.jpg", "photo"),
        ("b.jpg", "b.jpg", "photo"),
        ("c.mp4", "c.mp4", "video"),
    ]
    ok = await process_media_group("album", files, "chat", application)

    assert ok is True
    assert max_active >= 2
    download_mock.assert_not_awaited()

    summary_text = application.bot.send_message.await_args.kwargs["text"]
    lines = summary_text.splitlines()
    assert lines[-3:] == [
        f"{PHOTOS_PATH}/processed_a.jpg",
        f"{PHOTOS_PATH}/processed_b.jpg",
        f"{VIDEOS_PATH}/processed_c.mp4",
    ]
    for path in out_files.values():
        assert not path.exists()


@pytest.mark.asyncio
async def test_process_media_group_cleans_up_local_files_on_partial_failure(
    mocker, tmp_path
):
    """Local output files created by succeeded items are cleaned up when another item fails."""
    application = SimpleNamespace(bot=mocker.AsyncMock(), bot_data={})
    good_out = tmp_path / "good.jpg"
    good_out.write_bytes(b"ok")

    async def fake_wm_photo(input_path, processed_name, **kwargs):
        if input_path == "bad.jpg":
            raise RuntimeError("corrupt image")
        return str(good_out)

    mocker.patch(
        "telegram_auto_poster.bot.handlers.add_watermark_to_image",
        side_effect=fake_wm_photo,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.stats.record_processed",
        new_callable=mocker.AsyncMock,
    )
    mocker.patch(
        "telegram_auto_poster.bot.handlers.stats.record_error",
        new_callable=mocker.AsyncMock,
    )

    ok = await process_media_group(
        "album",
        [("good.jpg", "good.jpg", "photo"), ("bad.jpg", "bad.jpg", "photo")],
        "chat",
        application,
    )
    assert ok is False
    assert not good_out.exists()
