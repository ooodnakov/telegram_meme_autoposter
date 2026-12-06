"""Runtime internationalization utilities."""

from __future__ import annotations

import gettext as _gettext
import re
from contextvars import ContextVar
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Optional

from babel.messages.mofile import write_mo
from babel.messages.pofile import read_po
from telegram import Update
from telegram_auto_poster.config import CONFIG, Config

# Path to locales directory
_LOCALE_DIR = Path(__file__).resolve().parent.parent / "locales"
_LOCALE_CODE_RE = re.compile(r"^[a-z]{2,3}$")


def _normalize_locale(lang: Optional[str]) -> Optional[str]:
    """Normalize a locale/BCP-47 tag (e.g. ``ru-RU``) to a safe base language code."""
    if not lang or not isinstance(lang, str):
        return None
    base = lang.strip().replace("_", "-").split("-")[0].lower()
    if not _LOCALE_CODE_RE.match(base):
        return None
    return base


@lru_cache(maxsize=32)
def _load_translation(lang: Optional[str]) -> _gettext.NullTranslations:
    """Load and cache translations for ``lang``, compiling ``.po`` in memory if needed."""
    normalized = _normalize_locale(lang)
    if not normalized:
        return _gettext.NullTranslations()

    mo_path = _LOCALE_DIR / normalized / "LC_MESSAGES" / "messages.mo"
    if mo_path.exists():
        return _gettext.translation(
            "messages",
            localedir=_LOCALE_DIR,
            languages=[normalized],
            fallback=True,
        )

    po_path = _LOCALE_DIR / normalized / "LC_MESSAGES" / "messages.po"
    if po_path.exists():
        with po_path.open("rb") as fh:
            catalog = read_po(fh)
        buffer = BytesIO()
        write_mo(buffer, catalog)
        buffer.seek(0)
        return _gettext.GNUTranslations(buffer)

    return _gettext.translation(
        "messages",
        localedir=_LOCALE_DIR,
        languages=[normalized],
        fallback=True,
    )


# Context variable storing the current translator (None means use configured default)
_translator: ContextVar[_gettext.NullTranslations | None] = ContextVar(
    "translator",
    default=None,
)


def set_locale(lang: Optional[str]) -> None:
    """Set the active locale for the current context.

    Normalizes regional tags (e.g. ``en-US``, ``ru_RU``) to base language
    codes, validates against path traversal, and caches compiled ``.po``
    catalogs. Passing ``None`` activates the configured default language.
    """
    target = lang if lang is not None else getattr(CONFIG.i18n, "default", None)
    _translator.set(_load_translation(target))


def gettext(message: str) -> str:
    """Translate ``message`` using the active locale."""
    translator = _translator.get()
    if translator is None:
        translator = _load_translation(getattr(CONFIG.i18n, "default", None))
    return translator.gettext(message)


_ = gettext


def resolve_locale(update: Optional[Update], config: Optional[Config] = None) -> str:
    """Resolve the locale for a given Telegram update.

    Priority:
    1. Per-user preference from configuration.
    2. Telegram's ``language_code`` from the update.
    3. Configured default language.
    """
    active_config = config if config is not None else CONFIG
    user = getattr(update, "effective_user", None)
    user_id = getattr(user, "id", None)
    if user_id is not None:
        user_pref = active_config.i18n.users.get(user_id)
        if user_pref:
            return user_pref
        lang = getattr(user, "language_code", None)
        if lang:
            return lang
    return active_config.i18n.default
