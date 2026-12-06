"""Loguru-based logger configuration utilities."""

from __future__ import annotations

import logging
import os
import sys
from typing import TYPE_CHECKING, Any, Mapping

from loguru import logger

if TYPE_CHECKING:  # Only for type hints, not at runtime
    from loguru import Logger as LoguruLogger


class PropagateHandler(logging.Handler):
    """Redirect :mod:`loguru` log records to the standard ``logging`` module."""

    def emit(self, record: logging.LogRecord) -> None:
        """Forward a Loguru record to ``logging``.

        Args:
            record: Log record produced by :mod:`loguru`.

        """
        logging.getLogger(record.name).handle(record)


def _normalize_relative_path(raw_path: str) -> str:
    """Return a clean relative path without slicing off drive letters."""
    if not raw_path:
        return ""
    try:
        return os.path.relpath(raw_path)
    except ValueError:
        return raw_path


def custom_format(record: Mapping[str, Any]) -> str:
    """Return formatted log message template for loguru.

    Args:
        record: Loguru record dictionary.

    Returns:
        str: Formatted log template with relative path, metadata, and exception.

    """
    raw_path = str(getattr(record.get("file"), "path", "") or "")
    extra = record.get("extra")
    if isinstance(extra, dict):
        extra["rel_path"] = _normalize_relative_path(raw_path)
        path_placeholder = "{extra[rel_path]}"
    else:
        path_placeholder = "{file.path}"
    return (
        "<green>{time:YYYY-MM-DD HH:mm:ss.SSS}</green> | "
        "<level>{level: <8}</level> | "
        f"<cyan>{path_placeholder}</cyan>:<cyan>{{line}}</cyan> "
        "<cyan>{function}</cyan> - <level>{message}</level>\n{exception}"
    )


def setup_logger() -> "LoguruLogger":
    """Configure a :mod:`loguru` logger that also propagates to ``logging``.

    The returned logger prints colourful timestamped messages to stderr and
    forwards each message to the standard logging system so that third-party
    libraries using ``logging`` still produce output.

    Returns:
        loguru.Logger: Configured logger instance.

    """
    logger.remove()
    logger.add(sys.stderr, format=custom_format, colorize=True)  # type: ignore[arg-type]
    logger.add(PropagateHandler(), format="{message}")

    return logger
