from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot.permissions import (
    check_admin_rights,
    check_callback_admin_rights,
)
from telegram_auto_poster.config import (
    BotConfig,
    ChatsConfig,
    Config,
    TelegramConfig,
    WebConfig,
)


@pytest.fixture
def mock_update(mocker: MockerFixture):
    """Fixture to create a mock update object."""
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        message=SimpleNamespace(reply_text=mocker.AsyncMock()),
    )
    return update


@pytest.mark.asyncio
async def test_check_admin_rights_bot_data(mocker, mock_update):
    """Test that admin rights are granted if user ID is in bot_data."""
    context = SimpleNamespace(bot_data={"admin_ids": [123]})
    assert await check_admin_rights(mock_update, context) is True


@pytest.mark.asyncio
async def test_check_admin_rights_config(mocker, mock_update):
    """Test that admin rights are granted if user ID is in config."""
    context = SimpleNamespace(bot_data={})
    load_config_mock = mocker.patch(
        "telegram_auto_poster.bot.permissions.load_config",
        return_value=Config(
            telegram=TelegramConfig(
                api_id=1, api_hash="h", username="u", target_channels=["@c"]
            ),
            bot=BotConfig(
                bot_token="t", bot_username="b", bot_chat_id=999, admin_ids=[123]
            ),
            web=WebConfig(session_secret="s"),
            chats=ChatsConfig(selected_chats=["@a"], luba_chat="@b"),
        ),
    )
    assert await check_admin_rights(mock_update, context) is True
    assert load_config_mock.call_count == 1
    assert context.bot_data["admin_ids"] == [123]


@pytest.mark.asyncio
async def test_check_admin_rights_empty_bot_data_admin_ids_falls_back(
    mocker, mock_update
):
    """BOT-25: empty admin_ids list in bot_data falls back to config / bot_chat_id."""
    context = SimpleNamespace(bot_data={"admin_ids": []})
    mocker.patch(
        "telegram_auto_poster.bot.permissions.load_config",
        return_value=Config(
            telegram=TelegramConfig(
                api_id=1, api_hash="h", username="u", target_channels=["@c"]
            ),
            bot=BotConfig(bot_token="t", bot_username="b", bot_chat_id=123),
            web=WebConfig(session_secret="s"),
            chats=ChatsConfig(selected_chats=["@a"], luba_chat="@b"),
        ),
    )
    assert await check_admin_rights(mock_update, context) is True


@pytest.mark.asyncio
async def test_check_admin_rights_config_cached(mocker, mock_update):
    """Test that configuration is cached between calls."""
    context = SimpleNamespace(bot_data={})
    load_config_mock = mocker.patch(
        "telegram_auto_poster.bot.permissions.load_config",
        return_value=Config(
            telegram=TelegramConfig(
                api_id=1, api_hash="h", username="u", target_channels=["@c"]
            ),
            bot=BotConfig(
                bot_token="t", bot_username="b", bot_chat_id=999, admin_ids=[123]
            ),
            web=WebConfig(session_secret="s"),
            chats=ChatsConfig(selected_chats=["@a"], luba_chat="@b"),
        ),
    )
    assert await check_admin_rights(mock_update, context) is True
    assert await check_admin_rights(mock_update, context) is True
    assert load_config_mock.call_count == 1


@pytest.mark.asyncio
async def test_check_admin_rights_bot_chat_id(mocker, mock_update):
    """Test backward compatibility with bot_chat_id."""
    context = SimpleNamespace(bot_data={})
    load_config_mock = mocker.patch(
        "telegram_auto_poster.bot.permissions.load_config",
        return_value=Config(
            telegram=TelegramConfig(
                api_id=1, api_hash="h", username="u", target_channels=["@c"]
            ),
            bot=BotConfig(bot_token="t", bot_username="b", bot_chat_id=123),
            web=WebConfig(session_secret="s"),
            chats=ChatsConfig(selected_chats=["@a"], luba_chat="@b"),
        ),
    )
    assert await check_admin_rights(mock_update, context) is True
    assert load_config_mock.call_count == 1


@pytest.mark.asyncio
async def test_check_admin_rights_no_permission(mocker, mock_update):
    """Test that admin rights are denied if user is not an admin."""
    mock_update.effective_user.id = 456
    context = SimpleNamespace(bot_data={})
    mocker.patch(
        "telegram_auto_poster.bot.permissions.load_config",
        return_value=Config(
            telegram=TelegramConfig(
                api_id=1, api_hash="h", username="u", target_channels=["@c"]
            ),
            bot=BotConfig(
                bot_token="t", bot_username="b", bot_chat_id=999, admin_ids=[123]
            ),
            web=WebConfig(session_secret="s"),
            chats=ChatsConfig(selected_chats=["@a"], luba_chat="@b"),
        ),
    )
    assert await check_admin_rights(mock_update, context) is False
    mock_update.message.reply_text.assert_awaited_once_with(
        "У вас нет прав на использование этой команды."
    )


@pytest.mark.asyncio
async def test_check_admin_rights_edited_message_without_update_message(mocker):
    """BOT-17: edited updates have update.message=None; must not raise AttributeError."""
    eff_msg = SimpleNamespace(reply_text=mocker.AsyncMock())
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=456),
        message=None,
        effective_message=eff_msg,
    )
    context = SimpleNamespace(bot_data={"admin_ids": [123]})

    assert await check_admin_rights(update, context) is False
    eff_msg.reply_text.assert_awaited_once_with(
        "У вас нет прав на использование этой команды."
    )

    # Even with both message and effective_message missing, must not raise
    update_no_msg = SimpleNamespace(
        effective_user=None, message=None, effective_message=None
    )
    assert await check_admin_rights(update_no_msg, context) is False


@pytest.mark.asyncio
async def test_check_admin_rights_exception(mocker, mock_update):
    """Test that an error message is sent if an exception occurs."""
    context = SimpleNamespace(bot_data={})
    mocker.patch(
        "telegram_auto_poster.bot.permissions.load_config",
        side_effect=Exception("boom"),
    )
    assert await check_admin_rights(mock_update, context) is False
    mock_update.message.reply_text.assert_awaited_once_with(
        "Произошла ошибка при проверке прав доступа."
    )


@pytest.mark.asyncio
async def test_check_callback_admin_rights_bot_data(mocker):
    query = SimpleNamespace(answer=mocker.AsyncMock())
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=123),
        callback_query=query,
    )
    context = SimpleNamespace(bot_data={"admin_ids": [123]})

    assert await check_callback_admin_rights(update, context) is True
    query.answer.assert_not_called()


@pytest.mark.asyncio
async def test_check_callback_admin_rights_no_permission(mocker):
    query = SimpleNamespace(answer=mocker.AsyncMock())
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=456),
        callback_query=query,
    )
    context = SimpleNamespace(bot_data={"admin_ids": [123]})

    assert await check_callback_admin_rights(update, context) is False
    query.answer.assert_awaited_once_with(
        "У вас нет прав на это действие.", show_alert=True
    )
