import gettext as _gettext

import pytest
from pydantic import SecretStr
from telegram_auto_poster.config import (
    BotConfig,
    ChatsConfig,
    Config,
    I18nConfig,
    TelegramConfig,
    WebConfig,
)
from telegram_auto_poster.utils import i18n
from telegram_auto_poster.utils.i18n import _, resolve_locale, set_locale


@pytest.fixture(autouse=True)
def restore_locale_context():
    """Ensure the locale ContextVar is always restored after each test."""
    token = i18n._translator.set(None)
    try:
        yield
    finally:
        i18n._translator.reset(token)


class DummyUser:
    def __init__(self, user_id, language_code=None):
        self.id = user_id
        self.language_code = language_code


class DummyUpdate:
    def __init__(self, user):
        self.effective_user = user


def minimal_config(i18n_cfg):
    return Config(
        telegram=TelegramConfig(
            api_id=1, api_hash="a", username="u", target_channels=["c"]
        ),
        bot=BotConfig(bot_token=SecretStr("t"), bot_username="b", bot_chat_id=1),
        web=WebConfig(session_secret=SecretStr("s")),
        chats=ChatsConfig(selected_chats=["a"], luba_chat="b"),
        i18n=i18n_cfg,
    )


def test_resolve_locale_precedence():
    cfg = minimal_config(I18nConfig(default="ru", users={1: "en"}))
    upd1 = DummyUpdate(DummyUser(1, "es"))
    upd2 = DummyUpdate(DummyUser(2, "es"))
    upd3 = DummyUpdate(DummyUser(3, None))
    assert resolve_locale(upd1, cfg) == "en"
    assert resolve_locale(upd2, cfg) == "es"
    assert resolve_locale(upd3, cfg) == "ru"


def test_gettext_translates():
    set_locale("en")
    assert _("Привет! Присылай сюда свои мемы)") == "Hello! Send your memes here"
    assert _("Этот пост уже есть в канале.") == "This post is already in the channel."
    set_locale("ru")
    assert _("Привет! Присылай сюда свои мемы)") == "Привет! Присылай сюда свои мемы)"
    assert _("Send to batch!") == "В пакет!"
    assert _("No!") == "Нет!"
    assert _("Restore") == "Восстановить"
    assert _("comment") == "комментарий"


def test_set_locale_normalizes_regional_tags_and_blocks_traversal():
    set_locale("en-US")
    assert _("Привет! Присылай сюда свои мемы)") == "Hello! Send your memes here"

    set_locale("ru_RU")
    assert _("No!") == "Нет!"

    set_locale("../../etc/passwd")
    assert isinstance(i18n._translator.get(), _gettext.NullTranslations)
    assert _("Send to batch!") == "Send to batch!"


def test_load_translation_is_cached():
    i18n._load_translation.cache_clear()
    first = i18n._load_translation("ru-RU")
    second = i18n._load_translation("ru-RU")
    assert first is second
    assert i18n._load_translation.cache_info().hits >= 1
