"""Unit tests for TelegramMemeBot setup and polling configuration."""

from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram import Update
from telegram_auto_poster.bot.bot import TelegramMemeBot
from telegram_auto_poster.config import (
    BotConfig,
    ChatsConfig,
    Config,
    TelegramConfig,
    WebConfig,
)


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
        chats=ChatsConfig(selected_chats=["-1001234567890"], luba_chat="@luba"),
    )


@pytest.mark.asyncio
async def test_setup_configures_concurrency_and_connection_pools(mocker: MockerFixture):
    cfg = _make_config()
    bot_wrapper = TelegramMemeBot(cfg)

    fake_job_queue = SimpleNamespace(
        run_daily=mocker.MagicMock(),
        run_repeating=mocker.MagicMock(),
    )
    fake_app = SimpleNamespace(
        bot_data={},
        bot=SimpleNamespace(
            get_me=mocker.AsyncMock(
                return_value=SimpleNamespace(first_name="Bot", username="mybot")
            )
        ),
        job_queue=fake_job_queue,
        add_handler=mocker.MagicMock(),
        initialize=mocker.AsyncMock(),
    )

    recorded: dict[str, object] = {}

    class _FakeBuilder:
        def token(self, value: str):
            recorded["token"] = value
            return self

        def concurrent_updates(self, value: int):
            recorded["concurrent_updates"] = value
            return self

        def connection_pool_size(self, value: int):
            recorded["connection_pool_size"] = value
            return self

        def get_updates_connection_pool_size(self, value: int):
            recorded["get_updates_connection_pool_size"] = value
            return self

        def build(self):
            return fake_app

    mocker.patch(
        "telegram_auto_poster.bot.bot.ApplicationBuilder",
        return_value=_FakeBuilder(),
    )

    app = await bot_wrapper.setup()

    assert app is fake_app
    assert recorded == {
        "token": "123:token",
        "concurrent_updates": 16,
        "connection_pool_size": 32,
        "get_updates_connection_pool_size": 4,
    }


@pytest.mark.asyncio
async def test_start_polling_uses_zero_interval_and_30s_timeout(mocker: MockerFixture):
    cfg = _make_config()
    bot_wrapper = TelegramMemeBot(cfg)
    updater = SimpleNamespace(start_polling=mocker.AsyncMock())
    bot_wrapper.application = SimpleNamespace(
        start=mocker.AsyncMock(),
        updater=updater,
    )

    await bot_wrapper.start_polling()

    bot_wrapper.application.start.assert_awaited_once()
    updater.start_polling.assert_awaited_once_with(
        poll_interval=0.0,
        timeout=30,
        bootstrap_retries=1,
        allowed_updates=Update.ALL_TYPES,
        drop_pending_updates=False,
    )
