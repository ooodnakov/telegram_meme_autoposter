from types import SimpleNamespace

import pytest
from telegram_auto_poster.utils import i18n
from telegram_auto_poster.utils.ui import (
    CALLBACK_COMMENT,
    CALLBACK_PUSH,
    approval_keyboard,
    comment_enabled_from_message,
    trashed_keyboard,
)


@pytest.fixture(autouse=True)
def english_locale():
    """Run UI tests with deterministic English locale and restore afterwards."""
    token = i18n._translator.set(None)
    i18n.set_locale("en")
    try:
        yield
    finally:
        i18n._translator.reset(token)


def test_approval_keyboard_default_push():
    markup = approval_keyboard()
    callbacks = [btn.callback_data for row in markup.inline_keyboard for btn in row]
    assert CALLBACK_PUSH in callbacks
    assert f"{CALLBACK_COMMENT}:1" in callbacks
    assert markup.inline_keyboard[-1][0].text == "✍️ Attribution: ON"


def test_approval_keyboard_localized_in_russian():
    i18n.set_locale("ru")
    markup = approval_keyboard(comment_enabled=False)
    assert markup.inline_keyboard[0][0].text == "📦 В пакет"
    assert markup.inline_keyboard[1][1].text == "🗑 В корзину"
    assert markup.inline_keyboard[-1][0].text == "✍️ Подпись: ВЫКЛ"
    assert trashed_keyboard().inline_keyboard[0][0].text == "♻️ Восстановить"


def test_approval_keyboard_can_disable_comment():
    markup = approval_keyboard(comment_enabled=False)
    assert markup.inline_keyboard[-1][0].callback_data == f"{CALLBACK_COMMENT}:0"
    assert markup.inline_keyboard[-1][0].text == "✍️ Attribution: OFF"


def test_approval_keyboard_can_hide_comment_for_channel_posts():
    markup = approval_keyboard(include_comment=False)
    callbacks = [btn.callback_data for row in markup.inline_keyboard for btn in row]
    assert f"{CALLBACK_COMMENT}:0" not in callbacks
    assert f"{CALLBACK_COMMENT}:1" not in callbacks
    assert all(
        "comment" not in btn.text for row in markup.inline_keyboard for btn in row
    )


def test_comment_enabled_from_message_defaults_on_for_legacy_markup():
    assert comment_enabled_from_message(SimpleNamespace(reply_markup=None)) is True


def test_comment_enabled_from_message_reads_toggle_state():
    markup = approval_keyboard(comment_enabled=False)
    assert comment_enabled_from_message(SimpleNamespace(reply_markup=markup)) is False


def test_approval_keyboard_channel_prompt():
    channels = ["@c1", "@c2"]
    markup = approval_keyboard(channels, True)
    callbacks = [btn.callback_data for row in markup.inline_keyboard for btn in row]
    assert f"{CALLBACK_PUSH}:@c1" in callbacks
    assert f"{CALLBACK_PUSH}:@c2" in callbacks
    assert f"{CALLBACK_PUSH}:all" in callbacks
