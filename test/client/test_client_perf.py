"""Performance and concurrency tests for TelegramMemeClient."""

import asyncio
import os
from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.client.client import TelegramMemeClient
from telegram_auto_poster.config import (
    BotConfig,
    ChatsConfig,
    Config,
    TelegramConfig,
    WebConfig,
)
from telethon import types as tl_types


def _make_config(selected_chats: list[str] | None = None) -> Config:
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
            selected_chats=(
                selected_chats if selected_chats is not None else ["-1001234567890"]
            ),
            luba_chat="@luba",
        ),
    )


@pytest.mark.asyncio
async def test_refresh_selected_chats_throttles_config_reload(mocker: MockerFixture):
    cfg = _make_config()
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient",
        return_value=SimpleNamespace(),
    )
    reload_mock = mocker.patch(
        "telegram_auto_poster.client.client.reload_config_if_changed",
        return_value=(False, cfg),
    )
    now = [100.0]
    mocker.patch(
        "telegram_auto_poster.client.client.time.monotonic",
        side_effect=lambda: now[0],
    )

    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)

    await client._refresh_selected_chats()
    assert reload_mock.call_count == 1

    # Within 2.0s window: skipped
    now[0] = 101.0
    await client._refresh_selected_chats()
    assert reload_mock.call_count == 1

    # force=True bypasses throttle
    await client._refresh_selected_chats(force=True)
    assert reload_mock.call_count == 2

    # Beyond 2.0s window: reloads again
    now[0] = 103.5
    await client._refresh_selected_chats()
    assert reload_mock.call_count == 3


@pytest.mark.asyncio
async def test_is_selected_chat_short_circuits_without_get_chat(mocker: MockerFixture):
    cfg = _make_config(selected_chats=["-1001234567890", "555666"])
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient",
        return_value=SimpleNamespace(),
    )
    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    mocker.patch.object(client, "_refresh_selected_chats", new=mocker.AsyncMock())

    # 1. Matching marked chat_id skips get_chat()
    ev_match = SimpleNamespace(
        chat_id=-1001234567890, chat=None, get_chat=mocker.AsyncMock()
    )
    assert await client._is_selected_chat(ev_match) is True
    ev_match.get_chat.assert_not_awaited()

    # 2. Matching bare channel ID encoded in marked chat_id skips get_chat()
    ev_bare = SimpleNamespace(
        chat_id=-1000000555666, chat=None, get_chat=mocker.AsyncMock()
    )
    assert await client._is_selected_chat(ev_bare) is True
    ev_bare.get_chat.assert_not_awaited()

    # 3. Non-matching chat_id with no configured usernames skips get_chat()
    ev_miss = SimpleNamespace(
        chat_id=-1009999999999, chat=None, get_chat=mocker.AsyncMock()
    )
    assert await client._is_selected_chat(ev_miss) is False
    ev_miss.get_chat.assert_not_awaited()

    # 4. Configured username falls back to get_chat() when chat is None
    client._update_selected_chat_lookup(["-1001234567890", "@memes_src"])
    ev_user = SimpleNamespace(
        chat_id=-1009999999999,
        chat=None,
        get_chat=mocker.AsyncMock(
            return_value=SimpleNamespace(id=9999999999, username="Memes_Src")
        ),
    )
    assert await client._is_selected_chat(ev_user) is True
    ev_user.get_chat.assert_awaited_once()


@pytest.mark.asyncio
async def test_handle_album_event_downloads_concurrently_preserves_order_and_cleans_up(
    mocker: MockerFixture,
):
    cfg = _make_config(selected_chats=["-1001234567890"])
    both_started = asyncio.Event()
    in_flight = 0
    created_paths: list[str] = []

    async def _concurrent_download(media_obj, file=None):
        nonlocal in_flight
        created_paths.append(file)
        in_flight += 1
        if in_flight == 2:
            both_started.set()
        await asyncio.wait_for(both_started.wait(), timeout=1.0)
        # Item 1 finishes faster than item 0 to test ordering preservation
        if getattr(media_obj, "id", 0) == 1:
            await asyncio.sleep(0.02)
        with open(file, "wb") as fh:
            fh.write(f"img-{media_obj.id}".encode())
        return file

    fake_tl = SimpleNamespace(
        download_media=mocker.AsyncMock(side_effect=_concurrent_download)
    )
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient", return_value=fake_tl
    )
    mocker.patch("telegram_auto_poster.client.client.CONFIG", cfg)
    mocker.patch("telegram_auto_poster.client.client.stats_module.stats", None)
    mocker.patch(
        "telegram_auto_poster.client.client.calculate_image_hash",
        side_effect=lambda p: f"hash-{os.path.basename(p)}",
    )
    mocker.patch(
        "telegram_auto_poster.client.client.is_duplicate_hash", return_value=False
    )
    captured_files: list[tuple[str, str, str]] = []

    async def _capture_group(_title, files, *_args, **_kwargs):
        captured_files.extend(files)
        for p, _b, _t in files:
            assert os.path.exists(p)

    mocker.patch(
        "telegram_auto_poster.client.client.process_media_group",
        side_effect=_capture_group,
    )

    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    mocker.patch.object(client, "_refresh_selected_chats", new=mocker.AsyncMock())

    album_event = SimpleNamespace(
        chat_id=-1001234567890,
        grouped_id=42,
        chat=SimpleNamespace(id=-1001234567890, username="src"),
        messages=[
            SimpleNamespace(
                id=101,
                media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=1)),
            ),
            SimpleNamespace(
                id=102,
                media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=2)),
            ),
        ],
    )

    await client._handle_album_event(album_event)

    assert len(captured_files) == 2
    assert "_101_" in captured_files[0][1]
    assert "_102_" in captured_files[1][1]
    # All temporary files cleaned up in finally
    assert all(not os.path.exists(p) for p in created_paths)


@pytest.mark.asyncio
async def test_handle_album_event_cleans_all_temp_files_on_partial_error(
    mocker: MockerFixture,
):
    cfg = _make_config(selected_chats=["-1001234567890"])
    created_paths: list[str] = []

    async def _download_with_failure(media_obj, file=None):
        created_paths.append(file)
        if getattr(media_obj, "id", 0) == 2:
            raise RuntimeError("download boom")
        with open(file, "wb") as fh:
            fh.write(b"img-1")
        return file

    fake_tl = SimpleNamespace(
        download_media=mocker.AsyncMock(side_effect=_download_with_failure)
    )
    mocker.patch(
        "telegram_auto_poster.client.client.TelegramClient", return_value=fake_tl
    )
    mocker.patch("telegram_auto_poster.client.client.CONFIG", cfg)
    mocker.patch("telegram_auto_poster.client.client.stats_module.stats", None)
    mocker.patch(
        "telegram_auto_poster.client.client.calculate_image_hash",
        return_value="hash-1",
    )
    mocker.patch(
        "telegram_auto_poster.client.client.is_duplicate_hash", return_value=False
    )
    proc_group = mocker.patch(
        "telegram_auto_poster.client.client.process_media_group",
        new=mocker.AsyncMock(),
    )

    client = TelegramMemeClient(SimpleNamespace(bot_data={}), cfg)
    mocker.patch.object(client, "_refresh_selected_chats", new=mocker.AsyncMock())

    album_event = SimpleNamespace(
        chat_id=-1001234567890,
        grouped_id=43,
        chat=SimpleNamespace(id=-1001234567890, username="src"),
        messages=[
            SimpleNamespace(
                id=201,
                media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=1)),
            ),
            SimpleNamespace(
                id=202,
                media=tl_types.MessageMediaPhoto(photo=SimpleNamespace(id=2)),
            ),
        ],
    )

    await client._handle_album_event(album_event)

    proc_group.assert_not_awaited()
    assert len(created_paths) == 2
    assert all(not os.path.exists(p) for p in created_paths)
