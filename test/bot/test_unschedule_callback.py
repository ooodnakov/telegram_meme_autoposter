from types import SimpleNamespace

import pytest
from pytest_mock import MockerFixture
from telegram_auto_poster.bot.callbacks import unschedule_callback


@pytest.mark.asyncio
async def test_unschedule_callback_invalid_data(mocker: MockerFixture):
    message = SimpleNamespace(reply_text=mocker.AsyncMock())
    query = SimpleNamespace(
        data="/unschedule:abc",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))

    await unschedule_callback(update, SimpleNamespace(bot_data={"admin_ids": [1]}))

    message.reply_text.assert_awaited_once_with("Invalid request")


@pytest.mark.asyncio
async def test_unschedule_callback_rejects_negative_index(mocker: MockerFixture):
    mocker.patch(
        "telegram_auto_poster.bot.callbacks.db.get_scheduled_posts",
        return_value=[("scheduled/a.jpg", 0)],
    )
    remove = mocker.patch("telegram_auto_poster.bot.callbacks.db.remove_scheduled_post")
    message = SimpleNamespace(
        reply_text=mocker.AsyncMock(),
        edit_text=mocker.AsyncMock(),
    )
    query = SimpleNamespace(
        data="/unschedule:-1",
        message=message,
        answer=mocker.AsyncMock(),
        from_user=SimpleNamespace(id=1),
    )
    update = SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=1))

    await unschedule_callback(update, SimpleNamespace(bot_data={"admin_ids": [1]}))

    remove.assert_not_called()
    message.edit_text.assert_awaited_once_with("No posts scheduled.")
