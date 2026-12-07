"""Modular FastAPI routers for the administrative web dashboard."""

from telegram_auto_poster.web.routers import (
    auth,
    events,
    jobs,
    media,
    queue,
    settings,
    stats,
    upload,
)

ALL_ROUTERS = (
    auth.router,
    media.router,
    queue.router,
    stats.router,
    settings.router,
    jobs.router,
    events.router,
    upload.router,
)

__all__ = [
    "ALL_ROUTERS",
    "auth",
    "events",
    "jobs",
    "media",
    "queue",
    "settings",
    "stats",
    "upload",
]
