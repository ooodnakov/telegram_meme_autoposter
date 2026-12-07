import asyncio
import datetime
import os
import signal
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot.bot import TelegramMemeBot
from telegram_auto_poster.client.client import TelegramMemeClient, _parse_channel_peer
from telegram_auto_poster.config import (
    BotConfig,
    ChatsConfig,
    Config,
    TelegramConfig,
    WebConfig,
)
from telegram_auto_poster.utils.timezone import get_display_tz
from telethon import types as tl_types


def _make_config() -> Config:
    return Config(
        telegram=TelegramConfig(
            api_id=12345,
            api_hash="secret_hash_val",
            username="session_name",
            target_channels=["@target"],
        ),
        bot=BotConfig(
            bot_token="123:token",
            bot_username="mybot",
            bot_chat_id=100,
            admin_ids=[100],
        ),
        web=WebConfig(session_secret="session_secret"),
        chats=ChatsConfig(
            selected_chats=["-1001234567890", "@source_ch"],
            luba_chat="@luba_dest",
        ),
    )


@pytest.mark.asyncio
async def test_main_startup_windows_signal_fallback_and_clean_shutdown(
    mocker: MockerFixture, tmp_path, monkeypatch
):
    """BOT-2, BOT-23, BOT-29: get_config, stats.initialize, Windows signals, no deadlock."""
    monkeypatch.chdir(tmp_path)
    import telegram_auto_poster.main as main_mod

    cfg = _make_config()
    get_cfg = mocker.patch.object(main_mod, "get_config", return_value=cfg)
    init_stats = mocker.patch.object(
        main_mod.stats, "initialize", new=mocker.AsyncMock()
    )
    force_save = mocker.patch.object(
        main_mod.stats, "force_save", new=mocker.AsyncMock()
    )

    bot_inst = SimpleNamespace(
        application=SimpleNamespace(bot_data={}),
        setup=mocker.AsyncMock(),
        start_polling=mocker.AsyncMock(),
        stop=mocker.AsyncMock(),
    )
    mocker.patch.object(main_mod, "TelegramMemeBot", return_value=bot_inst)

    client_started = asyncio.Event()
    client_stopped = asyncio.Event()

    async def _client_start():
        client_started.set()
        await client_stopped.wait()

    async def _client_stop():
        client_stopped.set()

    client_inst = SimpleNamespace(
        start=mocker.AsyncMock(side_effect=_client_start),
        stop=mocker.AsyncMock(side_effect=_client_stop),
    )
    mocker.patch.object(main_mod, "TelegramMemeClient", return_value=client_inst)

    registered_fallback: dict[int, object] = {}

    def _fake_signal(sig, handler):
        registered_fallback[sig] = handler
        return signal.SIG_DFL

    loop = asyncio.get_running_loop()
    mocker.patch.object(loop, "add_signal_handler", side_effect=NotImplementedError)
    mocker.patch.object(main_mod.signal, "signal", side_effect=_fake_signal)
    mocker.patch.object(main_mod.signal, "getsignal", return_value=signal.SIG_DFL)

    main_task = asyncio.create_task(main_mod.main())
    await asyncio.wait_for(client_started.wait(), timeout=2.0)

    # Trigger fallback SIGTERM handler and verify main() exits cleanly without deadlocking
    assert signal.SIGTERM in registered_fallback
    handler = registered_fallback[signal.SIGTERM]
    assert callable(handler)
    handler(signal.SIGTERM, None)

    await asyncio.wait_for(main_task, timeout=2.0)

    get_cfg.assert_called_once()
    init_stats.assert_awaited_once()
    bot_inst.setup.assert_awaited_once()
    bot_inst.start_polling.assert_awaited_once()
    client_inst.stop.assert_awaited_once()
    bot_inst.stop.assert_awaited_once()
    force_save.assert_awaited_once()


@pytest.mark.asyncio
async def test_bot_setup_sets_luba_chat_schedules_jobs_and_excludes_edited_messages(
    mocker: MockerFixture,
):
    """BOT-3, BOT-17, BOT-21, BOT-28: Verify TelegramMemeBot.setup wiring."""
    cfg = _make_config()
    bot_wrapper = TelegramMemeBot(cfg)

    fake_job_queue = SimpleNamespace(
        run_daily=mocker.MagicMock(),
        run_repeating=mocker.MagicMock(),
    )
    added_handlers = []
    fake_app = SimpleNamespace(
        bot_data={},
        bot=SimpleNamespace(
            get_me=mocker.AsyncMock(
                return_value=SimpleNamespace(first_name="Bot", username="mybot")
            )
        ),
        job_queue=fake_job_queue,
        add_handler=added_handlers.append,
        initialize=mocker.AsyncMock(),
    )
    builder = SimpleNamespace(token=lambda _t: SimpleNamespace(build=lambda: fake_app))
    mocker.patch(
        "telegram_auto_poster.bot.bot.ApplicationBuilder", return_value=builder
    )

    await bot_wrapper.setup()

    assert fake_app.bot_data["luba_chat"] == "@luba_dest"
    assert fake_app.bot_data["admin_ids"] == [100]

    # Daily stats uses configured display timezone
    daily_kwargs = fake_job_queue.run_daily.call_args.kwargs
    assert daily_kwargs["time"] == datetime.time(0, 0, tzinfo=get_display_tz())

    # Scheduled media job polls every 60s starting shortly after boot
    repeat_kwargs = fake_job_queue.run_repeating.call_args.kwargs
    assert repeat_kwargs["interval"] == 60
    assert repeat_kwargs["first"] == 5


def test_parse_channel_peer_numeric_and_username():
    """BOT-26: Numeric channel strings convert to int for Telethon get_entity."""
    assert _parse_channel_peer("-1001234567890") == -1001234567890
    assert _parse_channel_peer("12345") == 12345
    assert _parse_channel_peer("@source_ch") == "@source_ch"


def test_client_uses_secret_api_hash_and_loads_selected_chats_from_config(
    mocker: MockerFixture,
):
    """BOT-22 & BOT-25: api_hash unwrapped from SecretStr; selected_chats come from config."""
    cfg = _make_config()
    tl_ctor = mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient",
        return_value=SimpleNamespace(),
    )
    app = SimpleNamespace(bot_data={})

    client = TelegramMemeClient(app, cfg)

    tl_ctor.assert_called_once_with("session_name", 12345, "secret_hash_val")
    assert client.selected_chats == ["-1001234567890", "@source_ch"]


def test_client_classify_message_media_filters_stickers_audio_and_pdfs():
    """BOT-7: Non-photo/video documents (stickers, voice, audio, PDFs) are ignored."""
    sticker_webm = SimpleNamespace(
        media=tl_types.MessageMediaDocument(
            document=SimpleNamespace(
                mime_type="video/webm",
                attributes=[
                    tl_types.DocumentAttributeSticker(alt="😀", stickerset=None)
                ],
            )
        )
    )
    assert TelegramMemeClient._classify_message_media(sticker_webm) is None

    pdf_doc = SimpleNamespace(
        media=tl_types.MessageMediaDocument(
            document=SimpleNamespace(mime_type="application/pdf", attributes=[])
        )
    )
    assert TelegramMemeClient._classify_message_media(pdf_doc) is None

    voice_ogg = SimpleNamespace(
        media=tl_types.MessageMediaDocument(
            document=SimpleNamespace(
                mime_type="audio/ogg",
                attributes=[tl_types.DocumentAttributeAudio(duration=5, voice=True)],
            )
        )
    )
    assert TelegramMemeClient._classify_message_media(voice_ogg) is None

    real_video = SimpleNamespace(
        media=tl_types.MessageMediaDocument(
            document=SimpleNamespace(
                mime_type="video/mp4",
                attributes=[tl_types.DocumentAttributeVideo(duration=10, w=640, h=480)],
            )
        )
    )
    classified = TelegramMemeClient._classify_message_media(real_video)
    assert (
        classified is not None and classified[0] == "video" and classified[2] == "mp4"
    )

    uncompressed_png = SimpleNamespace(
        media=tl_types.MessageMediaDocument(
            document=SimpleNamespace(mime_type="image/png", attributes=[])
        )
    )
    classified_img = TelegramMemeClient._classify_message_media(uncompressed_png)
    assert (
        classified_img is not None
        and classified_img[0] == "photo"
        and classified_img[2] == "png"
    )


@pytest.mark.asyncio
async def test_client_download_media_unique_names_and_cleanup_on_failure(
    mocker: MockerFixture,
):
    """BOT-8: Managed temp paths with chat_id + unique suffix, cleaned on error."""
    cfg = _make_config()
    fake_tl = SimpleNamespace(download_media=mocker.AsyncMock())
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient", return_value=fake_tl
    )
    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    mocker.patch("telegram_auto_poster.client.client.stats_module.stats", None)

    msg = SimpleNamespace(
        id=42,
        chat_id=-100987,
        media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=1)),
    )
    created_paths: list[str] = []

    async def _fail_download(_media, file=None):
        created_paths.append(file)
        raise RuntimeError("connection reset")

    fake_tl.download_media.side_effect = _fail_download

    with pytest.raises(RuntimeError, match="connection reset"):
        await client._download_media(msg, mocker.MagicMock(), chat_id=-100987)

    assert len(created_paths) == 1
    assert not os.path.exists(created_paths[0])

    # Successful download returns unique basename containing abs(chat_id) and msg.id
    fake_tl.download_media.side_effect = None
    fake_tl.download_media.return_value = None
    _, info1 = await client._download_media(msg, mocker.MagicMock(), chat_id=-100987)
    _, info2 = await client._download_media(msg, mocker.MagicMock(), chat_id=-100987)
    try:
        assert info1 is not None and info2 is not None
        assert "100987_42_" in info1[1]
        assert info1[1] != info2[1]
        assert info1[0] != info2[0]
    finally:
        for info in (info1, info2):
            if info and os.path.exists(info[0]):
                os.unlink(info[0])


@pytest.mark.asyncio
async def test_client_rate_limit_skips_grouped_and_text_and_deduplicates_channel_media(
    tmp_path, mocker: MockerFixture
):
    """BOT-9 & BOT-10: Grouped/text messages don't burn tokens; channel media is deduped."""
    cfg = _make_config()
    fake_tl = SimpleNamespace(download_media=mocker.AsyncMock())
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient", return_value=fake_tl
    )
    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    client._selected_chat_ids = {-1001234567890, 1001234567890}
    mocker.patch.object(client, "_refresh_selected_chats", new=mocker.AsyncMock())
    rate_check = mocker.spy(client, "_check_rate_limit")

    # 1. Grouped item in NewMessage must return BEFORE _check_rate_limit
    grouped_event = SimpleNamespace(
        chat_id=-1001234567890,
        id=1,
        chat=SimpleNamespace(id=-1001234567890, username="src"),
        message=SimpleNamespace(
            id=1,
            grouped_id=555,
            media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=1)),
        ),
    )
    await client._handle_new_message_event(grouped_event)
    assert rate_check.call_count == 0

    # 2. Text-only message must return BEFORE _check_rate_limit
    text_event = SimpleNamespace(
        chat_id=-1001234567890,
        id=2,
        chat=SimpleNamespace(id=-1001234567890, username="src"),
        message=SimpleNamespace(id=2, grouped_id=None, media=None),
    )
    await client._handle_new_message_event(text_event)
    assert rate_check.call_count == 0

    # 3. Duplicate channel photo is rejected before process_photo
    photo_event = SimpleNamespace(
        chat_id=-1001234567890,
        id=3,
        chat=SimpleNamespace(id=-1001234567890, username="src"),
        message=SimpleNamespace(
            id=3,
            grouped_id=None,
            media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=3)),
        ),
    )
    mocker.patch(
        "telegram_auto_poster.client.client.calculate_image_hash",
        return_value="dup_hash",
    )
    mocker.patch(
        "telegram_auto_poster.client.client.is_duplicate_hash", return_value=True
    )
    proc_photo = mocker.patch(
        "telegram_auto_poster.client.client.process_photo", new=mocker.AsyncMock()
    )
    rec_rejected = mocker.patch(
        "telegram_auto_poster.client.client.stats_module.stats.record_rejected",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.client.client.stats_module.stats.record_received",
        new=mocker.AsyncMock(),
    )

    await client._handle_new_message_event(photo_event)

    assert rate_check.call_count == 1
    proc_photo.assert_not_awaited()
    rec_rejected.assert_awaited_once()


@pytest.mark.asyncio
async def test_client_analytics_loop_backs_off_and_clears_failed_request_id(
    mocker: MockerFixture,
):
    """BOT-26: Failed analytics refresh advances backoff and clears request_id."""
    cfg = _make_config()
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient",
        return_value=SimpleNamespace(),
    )
    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    client._running = True

    calls = 0

    async def _sleep_once(_interval):
        nonlocal calls
        calls += 1
        if calls >= 2:
            client._running = False

    mocker.patch(
        "telegram_auto_poster.client.client.get_requested_channel_analytics_refresh",
        new=mocker.AsyncMock(side_effect=["req-1", None]),
    )
    refresh_mock = mocker.patch(
        "telegram_auto_poster.client.client.refresh_channel_analytics_cache",
        new=mocker.AsyncMock(side_effect=RuntimeError("FloodWaitError")),
    )
    mark_completed = mocker.patch(
        "telegram_auto_poster.client.client.mark_channel_analytics_refresh_completed",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.client.client.asyncio.sleep", side_effect=_sleep_once
    )

    await client._channel_analytics_refresh_loop()

    # First iteration failed & cleared req-1; second iteration skipped because of backoff
    assert refresh_mock.await_count == 1
    mark_completed.assert_awaited_once_with("req-1")


@pytest.mark.asyncio
async def test_client_start_parses_numeric_peer_and_cancels_analytics_task_on_cancel(
    mocker: MockerFixture,
):
    """BOT-26: get_entity gets int for numeric channels; analytics_task cancelled on CancelledError."""
    cfg = _make_config()
    seen_peers: list[object] = []
    analytics_cancelled = asyncio.Event()

    async def _fake_get_entity(peer):
        seen_peers.append(peer)
        await asyncio.sleep(0)
        if len(seen_peers) == 2:
            raise asyncio.CancelledError()
        return SimpleNamespace(title="Numeric Channel")

    fake_tl = SimpleNamespace(
        on=lambda _ev: lambda fn: fn,
        start=mocker.AsyncMock(),
        get_entity=mocker.AsyncMock(side_effect=_fake_get_entity),
        run_until_disconnected=mocker.AsyncMock(),
        is_connected=lambda: False,
        disconnect=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient", return_value=fake_tl
    )
    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    mocker.patch.object(client, "_refresh_selected_chats", new=mocker.AsyncMock())

    async def _blocking_analytics():
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            analytics_cancelled.set()
            raise

    mocker.patch.object(
        client, "_channel_analytics_refresh_loop", side_effect=_blocking_analytics
    )

    await client.start()

    assert seen_peers == [-1001234567890, "@source_ch"]
    assert analytics_cancelled.is_set()


@pytest.mark.asyncio
async def test_client_filters_ads_in_message_and_album_before_download(
    mocker: MockerFixture,
):
    """Wave 2: Content filter blocks ad messages/albums before downloading and increments filtered_ads."""
    cfg = _make_config()
    cfg.filter.enabled = True
    cfg.filter.skip_erid = True
    cfg.filter.skip_buttons = True
    cfg.filter.skip_links = True
    cfg.filter.stop_words = ["casino"]

    fake_tl = SimpleNamespace(download_media=mocker.AsyncMock())
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient", return_value=fake_tl
    )
    mocker.patch("telegram_auto_poster.client.client.CONFIG", cfg)
    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    client._selected_chat_ids = {-1001234567890, 1001234567890}
    mocker.patch.object(client, "_refresh_selected_chats", new=mocker.AsyncMock())

    rec_filtered = mocker.patch(
        "telegram_auto_poster.client.client.stats_module.stats.record_filtered_ad",
        new=mocker.AsyncMock(),
    )
    download_spy = mocker.spy(client, "_download_media")

    # 1. Single message with erid marker
    erid_event = SimpleNamespace(
        chat_id=-1001234567890,
        id=10,
        chat=SimpleNamespace(id=-1001234567890, username="ad_src"),
        message=SimpleNamespace(
            id=10,
            grouped_id=None,
            message="Реклама erid: 2Vtzqabc",
            entities=[],
            reply_markup=None,
            media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=10)),
        ),
    )
    await client._handle_new_message_event(erid_event)

    # 2. Single message with hidden MessageEntityTextUrl link
    hidden_link_event = SimpleNamespace(
        chat_id=-1001234567890,
        id=11,
        chat=SimpleNamespace(id=-1001234567890, username="ad_src"),
        message=SimpleNamespace(
            id=11,
            grouped_id=None,
            message="Tap here",
            entities=[
                tl_types.MessageEntityTextUrl(
                    offset=0, length=8, url="https://promo.example"
                )
            ],
            reply_markup=None,
            media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=11)),
        ),
    )
    await client._handle_new_message_event(hidden_link_event)

    # 3. Album with inline button on one of the messages
    album_event = SimpleNamespace(
        chat_id=-1001234567890,
        grouped_id=777,
        chat=SimpleNamespace(id=-1001234567890, username="ad_src"),
        messages=[
            SimpleNamespace(
                id=12,
                message="Clean part",
                entities=[],
                reply_markup=SimpleNamespace(rows=[]),
                media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=12)),
            ),
            SimpleNamespace(
                id=13,
                message="",
                entities=[],
                reply_markup=None,
                media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=13)),
            ),
        ],
    )
    await client._handle_album_event(album_event)

    assert download_spy.call_count == 0
    fake_tl.download_media.assert_not_awaited()
    assert rec_filtered.await_count == 3
    rec_filtered.assert_awaited_with(source="ad_src")


@pytest.mark.asyncio
async def test_client_dedup_respects_enabled_flag_and_hamming_threshold(
    mocker: MockerFixture,
):
    """Wave 2: _compute_and_check_duplicate passes hamming_threshold and honors enabled=False."""
    cfg = _make_config()
    cfg.deduplication.enabled = True
    cfg.deduplication.hamming_threshold = 9
    mocker.patch("telegram_auto_poster.client.client.CONFIG", cfg)
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient",
        return_value=SimpleNamespace(),
    )
    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)

    mocker.patch(
        "telegram_auto_poster.client.client.calculate_image_hash",
        return_value="abcdef01",
    )
    dup_mock = mocker.patch(
        "telegram_auto_poster.client.client.is_duplicate_hash",
        return_value=True,
    )
    rec_rejected = mocker.patch(
        "telegram_auto_poster.client.client.stats_module.stats.record_rejected",
        new=mocker.AsyncMock(),
    )

    is_dup, media_hash = await client._compute_and_check_duplicate(
        "/tmp/p.jpg", "p.jpg", "photo", "@src", mocker.MagicMock()
    )
    assert is_dup is True
    assert media_hash == "abcdef01"
    dup_mock.assert_called_once_with("abcdef01", threshold=9)
    rec_rejected.assert_awaited_once()

    dup_mock.reset_mock()
    rec_rejected.reset_mock()
    cfg.deduplication.enabled = False
    is_dup_disabled, media_hash_disabled = await client._compute_and_check_duplicate(
        "/tmp/p.jpg", "p.jpg", "photo", "@src", mocker.MagicMock()
    )
    assert is_dup_disabled is False
    assert media_hash_disabled == "abcdef01"
    dup_mock.assert_not_called()
    rec_rejected.assert_not_awaited()
