from __future__ import annotations

import io
from types import SimpleNamespace

from loguru import logger
from telegram_auto_poster.utils.logger_setup import (
    _normalize_relative_path,
    custom_format,
)


def test_custom_format_includes_exception_traceback():
    buf = io.StringIO()
    sink_id = logger.add(buf, format=custom_format, colorize=False)
    try:
        try:
            raise ValueError("secret-boom")
        except ValueError:
            logger.exception("operation failed")
    finally:
        logger.remove(sink_id)

    output = buf.getvalue()
    assert "operation failed" in output
    assert "ValueError: secret-boom" in output
    assert "Traceback" in output


def test_custom_format_handles_braces_and_angle_brackets_in_path():
    buf = io.StringIO()
    sink_id = logger.add(buf, format=custom_format, colorize=False)
    try:
        record = {
            "file": SimpleNamespace(path=r"C:\weird\{dir}\<tag>\mod.py"),
            "extra": {},
        }
        template = custom_format(record)
        assert "{extra[rel_path]}" in template
        assert "{exception}" in template
        assert "{dir}" not in template
        assert "<tag>" not in template
        assert r"{dir}\<tag>\mod.py" in record["extra"]["rel_path"]
        logger.info("hello")
    finally:
        logger.remove(sink_id)

    assert "hello" in buf.getvalue()


def test_normalize_relative_path_preserves_drive_letter_across_drives():
    # Even when path cannot be made relative (or on another drive), never slice [1:]
    normalized = _normalize_relative_path(r"Z:\nonexistent\file.py")
    assert not normalized.startswith(":\\")
