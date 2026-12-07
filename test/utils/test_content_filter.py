"""Unit tests for the anti-ad and spam content filter engine."""

from __future__ import annotations

from loguru import logger
from telegram_auto_poster.utils.content_filter import (
    FilterResult,
    contains_erid,
    contains_links,
    evaluate_content_filter,
)


def test_disabled_filter_never_blocks() -> None:
    result = evaluate_content_filter(
        "Buy now https://spam.example erid: 2Vtzq",
        has_buttons=True,
        has_links=True,
        enabled=False,
        stop_words=["buy now"],
        stop_regex=r"spam",
        skip_links=True,
        skip_buttons=True,
        skip_erid=True,
    )
    assert result == FilterResult(blocked=False, reason=None)


def test_skip_buttons_blocks_when_has_buttons() -> None:
    result = evaluate_content_filter(
        "Innocent meme",
        has_buttons=True,
        skip_buttons=True,
    )
    assert result.blocked is True
    assert result.reason == "inline_buttons"

    allowed = evaluate_content_filter(
        "Innocent meme",
        has_buttons=True,
        skip_buttons=False,
    )
    assert allowed.blocked is False


def test_erid_detection_variants() -> None:
    assert contains_erid("Реклама. erid: 2Vtzqxyz123") is True
    assert contains_erid("https://shop.ru/?erid=LjN8K123") is True
    assert contains_erid("ERID=ABC_99") is True
    assert contains_erid("Sheridan meme") is False
    assert contains_erid(None) is False

    blocked = evaluate_content_filter("Post with erid: 2Vtzq123", skip_erid=True)
    assert blocked == FilterResult(blocked=True, reason="erid_marker")

    allowed = evaluate_content_filter("Post with erid: 2Vtzq123", skip_erid=False)
    assert allowed.blocked is False


def test_links_and_mentions_detection() -> None:
    assert contains_links("Check https://example.com") is True
    assert contains_links("Visit http://foo.bar/baz") is True
    assert contains_links("Join t.me/+AbCdEf123") is True
    assert contains_links("Channel t.me/meme_channel") is True
    assert contains_links("Follow @meme_channel") is True
    assert contains_links("Contact user@example.com") is False
    assert contains_links("Plain meme caption") is False

    assert evaluate_content_filter(
        "Join t.me/+invite123",
        skip_links=True,
    ) == FilterResult(blocked=True, reason="links")

    assert evaluate_content_filter(
        "Plain caption",
        has_links=True,
        skip_links=True,
    ) == FilterResult(blocked=True, reason="links")

    assert (
        evaluate_content_filter(
            "Join t.me/+invite123",
            skip_links=False,
        ).blocked
        is False
    )


def test_stop_words_case_insensitive_matching() -> None:
    result = evaluate_content_filter(
        "Лучшее КАЗИНО дня!",
        stop_words=["ставки", "казино"],
    )
    assert result == FilterResult(blocked=True, reason="stop_word:казино")

    # Comma-separated string input should not iterate character-by-character.
    result_str = evaluate_content_filter(
        "hello world",
        stop_words="spam, casino",
    )
    assert result_str.blocked is False


def test_stop_regex_matches_and_invalid_regex_never_crashes() -> None:
    matched = evaluate_content_filter(
        "Promo code: SALE50 today",
        stop_regex=r"sale\d+",
    )
    assert matched == FilterResult(blocked=True, reason="stop_regex")

    logs: list[str] = []
    sink_id = logger.add(logs.append, level="WARNING")
    try:
        invalid = evaluate_content_filter(
            "Normal text",
            stop_regex=r"[unclosed(",
        )
    finally:
        logger.remove(sink_id)
    assert invalid == FilterResult(blocked=False, reason=None)
    assert any("Invalid content filter stop_regex" in msg for msg in logs)
