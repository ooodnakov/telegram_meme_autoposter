"""Pure content filtering helpers for anti-ad and spam intake screening."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache

from loguru import logger

_ERID_RE = re.compile(r"\berid\s*[:=]", re.IGNORECASE)
_LINK_RE = re.compile(
    r"(?:"
    r"https?://\S+"
    r"|\bt\.me/[\w+/?=&%.-]+"
    r"|\btelegram\.me/[\w+/?=&%.-]+"
    r"|(?:^|(?<=[^\w.]))@[A-Za-z][A-Za-z0-9_]{2,31}\b"
    r")",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class FilterResult:
    """Outcome of evaluating an incoming post against content filter rules."""

    blocked: bool
    reason: str | None = None


@lru_cache(maxsize=64)
def _compile_stop_regex(pattern: str) -> re.Pattern[str] | None:
    """Compile a user-configured stop regex safely, returning ``None`` if invalid."""
    try:
        return re.compile(pattern, re.IGNORECASE)
    except re.error as exc:
        logger.warning(f"Invalid content filter stop_regex {pattern!r}: {exc}")
        return None


def contains_erid(text: str | None) -> bool:
    """Return ``True`` when ``text`` contains a Russian ``erid`` ad marker."""
    if not text:
        return False
    return bool(_ERID_RE.search(text))


def contains_links(text: str | None) -> bool:
    """Return ``True`` when ``text`` contains URLs, ``t.me`` links, or ``@username`` mentions."""
    if not text:
        return False
    return bool(_LINK_RE.search(text))


def _normalize_stop_words(stop_words: Sequence[str]) -> list[str]:
    """Normalize stop-word entries into non-empty stripped strings."""
    if isinstance(stop_words, str):
        raw_items = stop_words.split(",")
    else:
        raw_items = list(stop_words)
    return [
        word.strip() for word in raw_items if isinstance(word, str) and word.strip()
    ]


def evaluate_content_filter(
    text: str | None = None,
    has_buttons: bool = False,
    has_links: bool = False,
    enabled: bool = True,
    stop_words: Sequence[str] = (),
    stop_regex: str | None = None,
    skip_links: bool = False,
    skip_buttons: bool = False,
    skip_erid: bool = True,
) -> FilterResult:
    """Evaluate caption/text and markup signals against configured filter rules.

    Args:
        text: Optional message text or caption to inspect.
        has_buttons: Whether the message includes inline/reply buttons.
        has_links: Whether the caller already detected links or URL entities.
        enabled: Master toggle; when ``False`` nothing is blocked.
        stop_words: Case-insensitive substrings that block the message.
        stop_regex: Optional regex pattern compiled with ``re.IGNORECASE``.
        skip_links: Block messages containing URLs, invite links, or ``@username``.
        skip_buttons: Block messages containing inline/reply buttons.
        skip_erid: Block messages containing ``erid=`` or ``erid:`` ad markers.

    Returns:
        :class:`FilterResult` indicating whether the item should be skipped and why.

    """
    if not enabled:
        return FilterResult(blocked=False, reason=None)

    if skip_buttons and has_buttons:
        return FilterResult(blocked=True, reason="inline_buttons")

    normalized_text = text.strip() if isinstance(text, str) else ""

    if skip_erid and contains_erid(normalized_text):
        return FilterResult(blocked=True, reason="erid_marker")

    if skip_links and (has_links or contains_links(normalized_text)):
        return FilterResult(blocked=True, reason="links")

    if normalized_text:
        folded_text = normalized_text.casefold()
        for word in _normalize_stop_words(stop_words):
            if word.casefold() in folded_text:
                return FilterResult(blocked=True, reason=f"stop_word:{word}")

        if isinstance(stop_regex, str) and stop_regex.strip():
            compiled = _compile_stop_regex(stop_regex.strip())
            if compiled is not None and compiled.search(normalized_text):
                return FilterResult(blocked=True, reason="stop_regex")

    return FilterResult(blocked=False, reason=None)
