"""Asynchronous statistics module backed solely by Valkey (Redis)."""

from __future__ import annotations

import datetime
import heapq
from collections.abc import Sequence
from typing import Any, Optional

from telegram_auto_poster.utils import db as db_module
from telegram_auto_poster.utils.db import (
    AsyncValkeyClient,
    _redis_key,
    _redis_meta_key,
    get_async_redis_client,
)
from telegram_auto_poster.utils.timezone import now_utc

LEADERBOARD_KEYS: tuple[str, ...] = ("submissions", "approved", "rejected")
ACTIVITY_SERIES_FIELDS: tuple[str, ...] = (
    "received",
    "processed",
    "approved",
    "rejected",
    "published",
    "deliveries",
    "scheduled",
    "rescheduled",
    "unscheduled",
    "errors",
)
HOURLY_ACTIVITY_FIELDS: tuple[str, ...] = ("approved", "rejected", "published")


class MediaStats:
    """Collect and retrieve runtime statistics using Valkey only."""

    _r_override: AsyncValkeyClient | None
    _initialized: bool

    names: list[str]
    """List of metric names that are tracked in Valkey."""

    _instance: "MediaStats" | None = None

    processing_histogram_bounds: tuple[float, ...]
    """Upper bounds (seconds) for processing time histogram buckets."""

    processing_histogram_labels: tuple[str, ...]
    """Human friendly labels for :attr:`processing_histogram_bounds`."""

    def __new__(cls) -> "MediaStats":  # pragma: no cover - singleton
        """Create or return the singleton instance without performing I/O."""
        if cls._instance is None:
            cls._instance = super().__new__(cls)
            cls._instance._r_override = None
            cls._instance._initialized = False
            cls._instance.names = [
                "media_received",
                "media_processed",
                "photos_received",
                "videos_received",
                "photos_processed",
                "videos_processed",
                "photos_approved",
                "videos_approved",
                "photos_rejected",
                "videos_rejected",
                "photos_added_to_batch",
                "videos_added_to_batch",
                "batch_sent",
                "processing_errors",
                "storage_errors",
                "telegram_errors",
                "list_operations",
                "client_reconnects",
                "rate_limit_drops",
                "publish_events",
                "channel_deliveries",
                "scheduled_posts",
                "rescheduled_posts",
                "unscheduled_posts",
                "filtered_ads",
            ]
            cls._instance.processing_histogram_bounds = (1.0, 2.0, 5.0, 10.0)
            cls._instance.processing_histogram_labels = (
                "<1s",
                "1-2s",
                "2-5s",
                "5-10s",
                "≥10s",
            )
        return cls._instance

    @property
    def r(self) -> AsyncValkeyClient:
        """Return the async Valkey client bound to the active event loop."""
        if self._r_override is not None:
            return self._r_override
        return get_async_redis_client()

    @r.setter
    def r(self, client: AsyncValkeyClient | None) -> None:
        if client is None or client is db_module._async_redis_client:
            self._r_override = None
        else:
            self._r_override = client

    async def initialize(self) -> None:
        """Idempotently initialise statistics counters in Valkey."""
        if self._initialized:
            return
        await self._init()
        self._initialized = True

    def _make_pipeline(self) -> Any | None:
        """Return a non-transactional Valkey pipeline, or ``None`` if unsupported."""
        pipeline_fn = getattr(self.r, "pipeline", None)
        if not callable(pipeline_fn):
            return None
        try:
            pipe = pipeline_fn(transaction=False)
        except TypeError:
            pipe = pipeline_fn()
        if not callable(getattr(pipe, "execute", None)):
            return None
        return pipe

    async def _execute_write_batch(
        self, commands: Sequence[tuple[str, tuple[Any, ...]]]
    ) -> None:
        """Execute multiple Valkey write commands in a single pipeline RTT.

        Falls back to sequential ``await`` calls when the underlying client
        (e.g., a lightweight test double) does not expose ``pipeline()`` or
        does not implement one of the queued pipeline commands.
        """
        if not commands:
            return
        pipe = self._make_pipeline()
        if pipe is not None and all(
            callable(getattr(pipe, cmd_name, None)) for cmd_name, _ in commands
        ):
            for cmd_name, args in commands:
                getattr(pipe, cmd_name)(*args)
            await pipe.execute()
            return

        for cmd_name, args in commands:
            await getattr(self.r, cmd_name)(*args)

    async def _init(self) -> None:
        """Initialise counters in Valkey if they do not exist."""
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("setnx", (_redis_key(scope, name), 0))
            for scope in ("daily", "total")
            for name in self.names
        ]
        commands.append(("setnx", (_redis_meta_key(), now_utc().isoformat())))
        await self._execute_write_batch(commands)

    async def _increment(self, name: str, scope: str = "daily", count: int = 1) -> None:
        """Increase a counter for ``name`` by ``count`` within ``scope``."""
        await self.r.incrby(_redis_key(scope, name), count)

    async def _record_duration(self, base: str, duration: float) -> None:
        """Record a timing metric for ``base`` measured in seconds."""
        await self._execute_write_batch(
            [
                ("incrbyfloat", (_redis_key("perf", f"{base}_total"), duration)),
                ("incrby", (_redis_key("perf", f"{base}_count"), 1)),
            ]
        )

    async def _record_activity(
        self, when: datetime.datetime, field: str, count: int
    ) -> None:
        """Increment a per-day activity field for ``when``."""

        key = _redis_key("activity", when.strftime("%Y-%m-%d"))
        await self.r.hincrby(key, field, count)

    async def _record_hourly_activity(
        self, hour: int, field: str, count: int = 1
    ) -> None:
        """Increment an hourly activity field."""

        key = _redis_key("hourly_activity", str(hour))
        await self.r.hincrby(key, field, count)

    async def _hash_count(self, key: str, field: str) -> int:
        """Return an integer hash value from Valkey."""

        value = await self.r.hget(key, field)
        return int(value) if value else 0

    def _coerce_datetime(
        self, value: datetime.datetime | int | float | None
    ) -> datetime.datetime | None:
        """Normalize ``value`` into a UTC datetime."""

        if value is None:
            return None
        if isinstance(value, datetime.datetime):
            return (
                value.astimezone(datetime.UTC)
                if value.tzinfo
                else value.replace(tzinfo=datetime.UTC)
            )
        return datetime.datetime.fromtimestamp(value, tz=datetime.UTC)

    async def record_submission(self, source: str) -> None:
        """Increase the submission count for ``source``."""
        if source:
            key = _redis_key("leaderboard", "submissions")
            await self._execute_write_batch(
                [
                    ("zincrby", (key, 1, source)),
                    ("persist", (key,)),
                ]
            )

    async def record_received(self, media_type: str) -> None:
        """Record that a piece of media of ``media_type`` was received."""
        day_key = now_utc().strftime("%Y-%m-%d")
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("incrby", (_redis_key("daily", "media_received"), 1)),
            ("incrby", (_redis_key("total", "media_received"), 1)),
            ("hincrby", (_redis_key("activity", day_key), "received", 1)),
        ]
        if media_type == "photo":
            commands.extend(
                [
                    ("incrby", (_redis_key("daily", "photos_received"), 1)),
                    ("incrby", (_redis_key("total", "photos_received"), 1)),
                ]
            )
        elif media_type == "video":
            commands.extend(
                [
                    ("incrby", (_redis_key("daily", "videos_received"), 1)),
                    ("incrby", (_redis_key("total", "videos_received"), 1)),
                ]
            )
        await self._execute_write_batch(commands)

    async def record_processed(self, media_type: str, processing_time: float) -> None:
        """Record that media was processed and log its duration."""
        day_key = now_utc().strftime("%Y-%m-%d")
        bucket = self._processing_histogram_bucket(processing_time)
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("incrby", (_redis_key("daily", "media_processed"), 1)),
            ("incrby", (_redis_key("total", "media_processed"), 1)),
            ("hincrby", (_redis_key("activity", day_key), "processed", 1)),
            (
                "incrbyfloat",
                (_redis_key("perf", f"{media_type}_processing_total"), processing_time),
            ),
            ("incrby", (_redis_key("perf", f"{media_type}_processing_count"), 1)),
            (
                "hincrby",
                (_redis_key("hist", f"{media_type}_processing"), bucket, 1),
            ),
        ]
        if media_type == "photo":
            commands.extend(
                [
                    ("incrby", (_redis_key("daily", "photos_processed"), 1)),
                    ("incrby", (_redis_key("total", "photos_processed"), 1)),
                ]
            )
        elif media_type == "video":
            commands.extend(
                [
                    ("incrby", (_redis_key("daily", "videos_processed"), 1)),
                    ("incrby", (_redis_key("total", "videos_processed"), 1)),
                ]
            )
        await self._execute_write_batch(commands)

    async def record_approved(
        self,
        media_type: str,
        filename: str | None = None,
        source: str | None = None,
        count: int = 1,
    ) -> None:
        """Record that an item was approved for publication."""
        name = "photos_approved" if media_type == "photo" else "videos_approved"
        ts = now_utc()
        hour_key = _redis_key("hourly", str(ts.hour))
        day_key = ts.strftime("%Y-%m-%d")
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("incrby", (_redis_key("daily", name), count)),
            ("incrby", (_redis_key("total", name), count)),
            ("incrby", (hour_key, count)),
            ("persist", (hour_key,)),
            (
                "hincrby",
                (_redis_key("hourly_activity", str(ts.hour)), "approved", count),
            ),
            ("hincrby", (_redis_key("activity", day_key), "approved", count)),
        ]
        if source:
            appr_key = _redis_key("leaderboard", "approved")
            commands.extend(
                [
                    ("zincrby", (appr_key, count, source)),
                    ("persist", (appr_key,)),
                ]
            )
        await self._execute_write_batch(commands)

    async def record_post_published(
        self,
        count: int = 1,
        *,
        timestamp: datetime.datetime | None = None,
        scheduled_for: datetime.datetime | int | float | None = None,
    ) -> None:
        """Record that ``count`` posts were published to the target channels."""

        ts = self._coerce_datetime(timestamp) or now_utc()
        day_key = ts.strftime("%Y-%m-%d")
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("incrby", (_redis_key("posts", day_key), 1)),
            ("incrby", (_redis_key("daily", "publish_events"), 1)),
            ("incrby", (_redis_key("total", "publish_events"), 1)),
            ("incrby", (_redis_key("daily", "channel_deliveries"), count)),
            ("incrby", (_redis_key("total", "channel_deliveries"), count)),
            ("hincrby", (_redis_key("hourly_activity", str(ts.hour)), "published", 1)),
            ("hincrby", (_redis_key("activity", day_key), "published", 1)),
            ("hincrby", (_redis_key("activity", day_key), "deliveries", count)),
        ]
        scheduled_dt = self._coerce_datetime(scheduled_for)
        if scheduled_dt is not None:
            delay_seconds = max(0.0, (ts - scheduled_dt).total_seconds())
            commands.extend(
                [
                    (
                        "incrbyfloat",
                        (_redis_key("perf", "schedule_delay_total"), delay_seconds),
                    ),
                    ("incrby", (_redis_key("perf", "schedule_delay_count"), 1)),
                    (
                        "hincrby",
                        (
                            _redis_key("hist", "schedule_delay"),
                            self._schedule_delay_bucket(delay_seconds),
                            1,
                        ),
                    ),
                ]
            )
        await self._execute_write_batch(commands)

    async def record_rejected(
        self, media_type: str, filename: str | None = None, source: str | None = None
    ) -> None:
        """Record that an item was rejected."""
        name = "photos_rejected" if media_type == "photo" else "videos_rejected"
        ts = now_utc()
        hour_key = _redis_key("hourly", str(ts.hour))
        day_key = ts.strftime("%Y-%m-%d")
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("incrby", (_redis_key("daily", name), 1)),
            ("incrby", (_redis_key("total", name), 1)),
            ("incrby", (hour_key, 1)),
            ("persist", (hour_key,)),
            ("hincrby", (_redis_key("hourly_activity", str(ts.hour)), "rejected", 1)),
            ("hincrby", (_redis_key("activity", day_key), "rejected", 1)),
        ]
        if source:
            rej_key = _redis_key("leaderboard", "rejected")
            commands.extend(
                [
                    ("zincrby", (rej_key, 1, source)),
                    ("persist", (rej_key,)),
                ]
            )
        await self._execute_write_batch(commands)

    async def record_scheduled(
        self,
        scheduled_for: datetime.datetime | int | float,
        *,
        created_at: datetime.datetime | None = None,
        is_reschedule: bool = False,
    ) -> None:
        """Record that an item was scheduled or rescheduled."""

        scheduled_dt = self._coerce_datetime(scheduled_for) or now_utc()
        created_dt = self._coerce_datetime(created_at) or now_utc()
        name = "rescheduled_posts" if is_reschedule else "scheduled_posts"
        field = "rescheduled" if is_reschedule else "scheduled"
        lead_seconds = max(0.0, (scheduled_dt - created_dt).total_seconds())
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", name), 1)),
                ("incrby", (_redis_key("total", name), 1)),
                (
                    "hincrby",
                    (_redis_key("activity", created_dt.strftime("%Y-%m-%d")), field, 1),
                ),
                (
                    "incrbyfloat",
                    (_redis_key("perf", "schedule_lead_total"), lead_seconds),
                ),
                ("incrby", (_redis_key("perf", "schedule_lead_count"), 1)),
            ]
        )

    async def record_unscheduled(self) -> None:
        """Record that a scheduled item was removed from the queue."""

        day_key = now_utc().strftime("%Y-%m-%d")
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", "unscheduled_posts"), 1)),
                ("incrby", (_redis_key("total", "unscheduled_posts"), 1)),
                ("hincrby", (_redis_key("activity", day_key), "unscheduled", 1)),
            ]
        )

    async def record_added_to_batch(self, media_type: str) -> None:
        """Record that media was added to the batch queue."""
        name = (
            "photos_added_to_batch"
            if media_type == "photo"
            else "videos_added_to_batch"
        )
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", name), 1)),
                ("incrby", (_redis_key("total", name), 1)),
            ]
        )

    async def record_batch_sent(self, count: int) -> None:
        """Record that a batch of ``count`` items was sent."""
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", "batch_sent"), count)),
                ("incrby", (_redis_key("total", "batch_sent"), count)),
            ]
        )

    async def record_client_reconnect(self) -> None:
        """Record that the Telegram client reconnected."""
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", "client_reconnects"), 1)),
                ("incrby", (_redis_key("total", "client_reconnects"), 1)),
            ]
        )

    async def record_rate_limit_drop(self) -> None:
        """Record that an update was dropped due to rate limiting."""
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", "rate_limit_drops"), 1)),
                ("incrby", (_redis_key("total", "rate_limit_drops"), 1)),
            ]
        )

    async def record_filtered_ad(self, *, source: str | None = None) -> None:
        """Record that an incoming post was skipped by the anti-ad content filter."""
        del source
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", "filtered_ads"), 1)),
                ("incrby", (_redis_key("total", "filtered_ads"), 1)),
            ]
        )

    async def record_error(self, error_type: str, error_message: str) -> None:
        """Record an error occurrence by ``error_type``."""
        if error_type == "processing":
            name = "processing_errors"
        elif error_type == "storage":
            name = "storage_errors"
        else:
            name = "telegram_errors"
        day_key = now_utc().strftime("%Y-%m-%d")
        await self._execute_write_batch(
            [
                ("incrby", (_redis_key("daily", name), 1)),
                ("incrby", (_redis_key("total", name), 1)),
                ("hincrby", (_redis_key("activity", day_key), "errors", 1)),
            ]
        )

    async def record_storage_operation(
        self, operation_type: str, duration: float
    ) -> None:
        """Record timing and counts for storage operations."""
        if operation_type not in ("upload", "download", "list"):
            return
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("incrbyfloat", (_redis_key("perf", f"{operation_type}_total"), duration)),
            ("incrby", (_redis_key("perf", f"{operation_type}_count"), 1)),
        ]
        if operation_type == "list":
            commands.extend(
                [
                    ("incrby", (_redis_key("daily", "list_operations"), 1)),
                    ("incrby", (_redis_key("total", "list_operations"), 1)),
                ]
            )
        await self._execute_write_batch(commands)

    async def get_daily_stats(
        self, reset_if_new_day: bool = True
    ) -> dict[str, int | str]:
        """Return daily statistics, resetting atomically if a new day has begun."""
        now = now_utc()
        last_reset_raw = await self.r.get(_redis_meta_key())
        if last_reset_raw:
            try:
                last_reset = datetime.datetime.fromisoformat(last_reset_raw)
            except ValueError:
                last_reset = now
        else:
            last_reset = now
        if reset_if_new_day and last_reset.date() < now.date():
            reset_lock_key = _redis_key("daily_reset_lock", now.date().isoformat())
            claimed = await self.r.set(
                reset_lock_key, now.isoformat(), nx=True, ex=86400
            )
            if claimed:
                try:
                    await self.reset_daily_stats()
                except Exception:
                    await self.r.delete(reset_lock_key)
                    raise
                last_reset = now
            else:
                refreshed_raw = await self.r.get(_redis_meta_key())
                if refreshed_raw:
                    try:
                        last_reset = datetime.datetime.fromisoformat(refreshed_raw)
                    except ValueError:
                        last_reset = now
        stats: dict[str, int | str] = {}
        for name in self.names:
            value = await self.r.get(_redis_key("daily", name)) or 0
            stats[name] = int(value)
        stats["last_reset"] = last_reset.isoformat()
        return stats

    async def get_total_stats(self) -> dict[str, int]:
        """Return all-time statistics."""
        stats: dict[str, int] = {}
        for name in self.names:
            value = await self.r.get(_redis_key("total", name)) or 0
            stats[name] = int(value)
        return stats

    async def get_daily_post_counts(self, days: int = 14) -> list[dict[str, str | int]]:
        """Return the number of posts published per day for the last ``days`` days."""

        today = now_utc().date()
        start = today - datetime.timedelta(days=days - 1)
        dates = [start + datetime.timedelta(days=i) for i in range(days)]
        keys = [_redis_key("posts", d.strftime("%Y-%m-%d")) for d in dates]
        if keys:
            raw_values = await self.r.mget(*keys)
        else:  # pragma: no cover - empty range safeguard
            raw_values = []
        results: list[dict[str, str | int]] = []
        for date_obj, value in zip(dates, raw_values):
            count = int(value) if value else 0
            results.append({"date": date_obj.isoformat(), "count": count})
        return results

    async def _avg(self, base: str) -> float:
        """Return the average duration recorded for ``base``."""
        total = await self.r.get(_redis_key("perf", f"{base}_total")) or 0
        count = await self.r.get(_redis_key("perf", f"{base}_count")) or 0
        return float(total) / int(count) if int(count) else 0.0

    async def get_performance_metrics(self) -> dict[str, float]:
        """Return average processing and transfer times in seconds."""
        return {
            "avg_photo_processing_time": await self._avg("photo_processing"),
            "avg_video_processing_time": await self._avg("video_processing"),
            "avg_upload_time": await self._avg("upload"),
            "avg_download_time": await self._avg("download"),
            "avg_schedule_lead_time": await self._avg("schedule_lead"),
            "avg_schedule_delay_time": await self._avg("schedule_delay"),
        }

    async def get_approval_rate_24h(self, daily: dict[str, int | str]) -> float:
        """Return approval percentage for the last 24 hours."""
        processed = int(daily["photos_processed"]) + int(daily["videos_processed"])
        approved = int(daily["photos_approved"]) + int(daily["videos_approved"])
        return (approved / processed * 100) if processed else 0.0

    async def get_approval_rate_total(self) -> float:
        """Return the all-time approval percentage."""
        ts = await self.get_total_stats()
        processed = ts["photos_processed"] + ts["videos_processed"]
        approved = ts["photos_approved"] + ts["videos_approved"]
        return (approved / processed * 100) if processed else 0.0

    async def get_success_rate_24h(self, daily: dict[str, int | str]) -> float:
        """Return success percentage for the last 24 hours, clamped to [0, 100]."""
        received = int(daily["media_received"])
        errors = (
            int(daily["processing_errors"])
            + int(daily["storage_errors"])
            + int(daily["telegram_errors"])
        )
        if received <= 0:
            return 0.0 if errors > 0 else 100.0
        rate = (received - errors) / received * 100
        return max(0.0, min(100.0, rate))

    async def get_busiest_hour(self) -> tuple[Optional[int], int]:
        """Return the hour with the most approved or rejected items."""
        max_count = 0
        max_hour: Optional[int] = None
        for hour in range(24):
            count = int(await self.r.get(_redis_key("hourly", str(hour))) or 0)
            if count > max_count:
                max_count = count
                max_hour = hour
        return max_hour, max_count

    async def get_leaderboard(self, limit: int = 10) -> dict[str, list[dict]]:
        """Return submission/approval/rejection leaderboards."""
        if limit <= 0:
            return {"submissions": [], "approved": [], "rejected": []}
        subs_key = _redis_key("leaderboard", "submissions")
        appr_key = _redis_key("leaderboard", "approved")
        rej_key = _redis_key("leaderboard", "rejected")
        subs_raw = dict(await self.r.zrevrange(subs_key, 0, -1, withscores=True))
        appr_raw = dict(await self.r.zrevrange(appr_key, 0, -1, withscores=True))
        rej_raw = dict(await self.r.zrevrange(rej_key, 0, -1, withscores=True))
        all_sources = set(subs_raw) | set(appr_raw) | set(rej_raw)
        entries: list[dict[str, int | float | str]] = []
        for src in all_sources:
            s = int(float(subs_raw.get(src, 0)))
            a = int(float(appr_raw.get(src, 0)))
            r = int(float(rej_raw.get(src, 0)))
            entries.append(
                {
                    "source": src,
                    "submissions": s,
                    "approved": a,
                    "rejected": r,
                    "approved_pct": (a / s * 100) if s else 0,
                    "rejected_pct": (r / s * 100) if s else 0,
                }
            )
        subs_sorted = heapq.nlargest(limit, entries, key=lambda x: x["submissions"])
        appr_sorted = heapq.nlargest(limit, entries, key=lambda x: x["approved"])
        rej_sorted = heapq.nlargest(limit, entries, key=lambda x: x["rejected"])
        return {
            "submissions": subs_sorted,
            "approved": appr_sorted,
            "rejected": rej_sorted,
        }

    async def get_source_acceptance(
        self, limit: int = 8
    ) -> list[dict[str, float | int | str]]:
        """Return per-source acceptance and rejection counts and rates."""

        if limit <= 0:
            return []
        subs_key = _redis_key("leaderboard", "submissions")
        appr_key = _redis_key("leaderboard", "approved")
        rej_key = _redis_key("leaderboard", "rejected")
        top_sources = await self.r.zrevrange(subs_key, 0, limit - 1, withscores=True)
        if not top_sources:
            return []
        sources = [
            raw_source.decode() if isinstance(raw_source, bytes) else raw_source
            for raw_source, _ in top_sources
        ]
        pipe = self.r.pipeline(transaction=False)
        for source in sources:
            pipe.zscore(appr_key, source)
            pipe.zscore(rej_key, source)
        scores = await pipe.execute()

        approved_scores = scores[::2]
        rejected_scores = scores[1::2]

        entries: list[dict[str, float | int | str]] = []
        for i, (_, raw_submissions) in enumerate(top_sources):
            source = sources[i]
            submissions = int(float(raw_submissions))
            approved = int(float(approved_scores[i] or 0))
            rejected = int(float(rejected_scores[i] or 0))
            decision_total = approved + rejected
            acceptance = (approved / decision_total) * 100 if decision_total else 0.0
            entries.append(
                {
                    "source": source,
                    "submissions": submissions,
                    "approved": approved,
                    "rejected": rejected,
                    "acceptance_rate": acceptance,
                }
            )
        return entries

    async def get_activity_series(self, days: int = 14) -> list[dict[str, str | int]]:
        """Return per-day activity totals for the last ``days`` days."""

        today = now_utc().date()
        start = today - datetime.timedelta(days=days - 1)
        dates = [start + datetime.timedelta(days=i) for i in range(days)]
        pipe = self.r.pipeline(transaction=False)
        for date_obj in dates:
            pipe.hgetall(_redis_key("activity", date_obj.isoformat()))
        raw_values = await pipe.execute() if dates else []

        entries: list[dict[str, str | int]] = []
        for date_obj, raw in zip(dates, raw_values):
            entry: dict[str, str | int] = {"date": date_obj.isoformat()}
            for field in ACTIVITY_SERIES_FIELDS:
                value = raw.get(field)
                if value is None and isinstance(raw, dict):
                    value = raw.get(field.encode())
                entry[field] = int(value) if value else 0
            entries.append(entry)
        return entries

    async def get_hourly_activity(self) -> list[dict[str, int]]:
        """Return approval, rejection, and publish counts by hour."""

        pipe = self.r.pipeline(transaction=False)
        for hour in range(24):
            pipe.hgetall(_redis_key("hourly_activity", str(hour)))
        raw_values = await pipe.execute()

        entries: list[dict[str, int]] = []
        for hour, raw in enumerate(raw_values):
            approved = int(raw.get("approved") or raw.get(b"approved") or 0)
            rejected = int(raw.get("rejected") or raw.get(b"rejected") or 0)
            published = int(raw.get("published") or raw.get(b"published") or 0)
            entries.append(
                {
                    "hour": hour,
                    "approved": approved,
                    "rejected": rejected,
                    "published": published,
                    "decisions": approved + rejected,
                }
            )
        return entries

    async def get_processing_histogram(self) -> dict[str, list[dict[str, str | int]]]:
        """Return histogram buckets for photo and video processing durations."""

        result: dict[str, list[dict[str, str | int]]] = {}
        for media_type in ("photo", "video"):
            key = _redis_key("hist", f"{media_type}_processing")
            raw = await self.r.hgetall(key) or {}
            processed: list[dict[str, str | int]] = []
            for label in self.processing_histogram_labels:
                value = raw.get(label)
                if value is None and isinstance(raw, dict):
                    # aiovalkey may return bytes keys/values
                    value = raw.get(label.encode())
                count = int(value) if value else 0
                processed.append({"label": label, "count": count})
            result[media_type] = processed
        return result

    async def get_schedule_delay_distribution(self) -> list[dict[str, int | str]]:
        """Return histogram buckets for scheduled publish delays."""

        key = _redis_key("hist", "schedule_delay")
        raw = await self.r.hgetall(key) or {}
        labels = ("<=5m", "5-30m", ">30m")
        entries: list[dict[str, int | str]] = []
        for label in labels:
            value = raw.get(label)
            if value is None and isinstance(raw, dict):
                value = raw.get(label.encode())
            entries.append({"label": label, "count": int(value) if value else 0})
        return entries

    async def get_schedule_health(self) -> dict[str, float | int]:
        """Return lead-time and on-time publishing metrics."""

        lead_seconds = await self._avg("schedule_lead")
        delay_seconds = await self._avg("schedule_delay")
        distribution = await self.get_schedule_delay_distribution()
        on_time = 0
        delayed = 0
        for entry in distribution:
            count = int(entry["count"])
            if entry["label"] == "<=5m":
                on_time += count
            delayed += count
        return {
            "avg_schedule_lead_hours": lead_seconds / 3600,
            "avg_schedule_delay_minutes": delay_seconds / 60,
            "scheduled_publish_count": delayed,
            "on_time_publish_rate": (on_time / delayed * 100) if delayed else 100.0,
        }

    async def generate_stats_report(self, reset_daily: bool = True) -> str:
        """Return a formatted statistics report for admins."""
        daily = await self.get_daily_stats(reset_if_new_day=reset_daily)
        total = await self.get_total_stats()
        perf = await self.get_performance_metrics()
        approval_24h = await self.get_approval_rate_24h(daily)
        approval_total = await self.get_approval_rate_total()
        success_24h = await self.get_success_rate_24h(daily)
        errors_24h = (
            int(daily.get("processing_errors", 0))
            + int(daily.get("storage_errors", 0))
            + int(daily.get("telegram_errors", 0))
        )
        errors_total = (
            total.get("processing_errors", 0)
            + total.get("storage_errors", 0)
            + total.get("telegram_errors", 0)
        )
        busiest_hour, count = await self.get_busiest_hour()
        busiest_display = (
            f"{busiest_hour}:00-{busiest_hour + 1}:00"
            if busiest_hour is not None
            else "N/A"
        )

        def fmt(icon: str, title: str, value: object, extra: str = "") -> str:
            return f"{icon} <b>{title}:</b> {value} {extra}".strip()

        header = "📊 <b>Statistics Report</b> 📊\n"
        daily_section = [
            "<b>Last 24 Hours:</b>\n",
            fmt("📥", "Media Received", daily.get("media_received", 0)),
            fmt("🖼️", "Photos Processed", daily.get("photos_processed", 0)),
            fmt("📹", "Videos Processed", daily.get("videos_processed", 0)),
            fmt(
                "✅",
                "Approved",
                f"{daily.get('photos_approved', 0)} photos, {daily.get('videos_approved', 0)} videos",
            ),
            fmt(
                "❌",
                "Rejected",
                f"{daily.get('photos_rejected', 0)} photos, {daily.get('videos_rejected', 0)} videos",
            ),
            fmt("📦", "Batches Sent", daily.get("batch_sent", 0)),
            fmt("🛡️", "Filtered Ads", daily.get("filtered_ads", 0)),
            fmt("📈", "Approval Rate", f"{approval_24h:.1f}%"),
            fmt("✨", "Success Rate", f"{success_24h:.1f}%"),
            fmt("🛑", "Errors", errors_24h),
            fmt("🕔", "Busiest Hour", busiest_display, f"({count} events)"),
        ]
        performance_section = [
            "\n<b>Performance Metrics:</b>\n",
            fmt(
                "🖼️",
                "Avg Photo Processing",
                f"{perf['avg_photo_processing_time']:.2f}s",
            ),
            fmt(
                "📹",
                "Avg Video Processing",
                f"{perf['avg_video_processing_time']:.2f}s",
            ),
            fmt("⬆️", "Avg Upload", f"{perf['avg_upload_time']:.2f}s"),
            fmt("⬇️", "Avg Download", f"{perf['avg_download_time']:.2f}s"),
        ]
        total_section = [
            "\n<b>All-Time Totals:</b>\n",
            fmt("🖼️", "Photos Processed", total.get("photos_processed", 0)),
            fmt("📹", "Videos Processed", total.get("videos_processed", 0)),
            fmt(
                "✅",
                "Approved",
                f"{total.get('photos_approved', 0)} photos, {total.get('videos_approved', 0)} videos",
            ),
            fmt(
                "❌",
                "Rejected",
                f"{total.get('photos_rejected', 0)} photos, {total.get('videos_rejected', 0)} videos",
            ),
            fmt("📦", "Batches Sent", total.get("batch_sent", 0)),
            fmt("🛡️", "Filtered Ads", total.get("filtered_ads", 0)),
            fmt("📈", "Approval Rate", f"{approval_total:.1f}%"),
            fmt("🛑", "Errors", errors_total),
            fmt("🗃️", "List Operations", total.get("list_operations", 0)),
        ]
        footer = [f"\n<i>Last reset: {daily.get('last_reset')}</i>"]

        return "\n".join(
            [
                header,
                "\n".join(daily_section),
                "\n".join(performance_section),
                "\n".join(total_section),
                "\n".join(footer),
            ]
        )

    async def reset_daily_stats(self) -> str:
        """Reset daily statistics and hourly counters."""
        now = now_utc().isoformat()
        commands: list[tuple[str, tuple[Any, ...]]] = [
            ("set", (_redis_key("daily", name), 0)) for name in self.names
        ]
        commands.append(("set", (_redis_meta_key(), now)))
        for hour in range(24):
            commands.append(("delete", (_redis_key("hourly", str(hour)),)))
            commands.append(("delete", (_redis_key("hourly_activity", str(hour)),)))
        await self._execute_write_batch(commands)
        return "Daily statistics have been reset."

    async def reset_leaderboard(self) -> str:
        """Clear all per-source submission and decision statistics."""

        keys = [_redis_key("leaderboard", key) for key in LEADERBOARD_KEYS]
        await self.r.delete(*keys)
        return "Leaderboard has been reset."

    async def force_save(self) -> None:
        """Trigger a non-blocking Valkey background snapshot to disk."""
        try:
            await self.r.bgsave()
        except Exception:  # pragma: no cover - best effort
            pass

    async def _record_processing_histogram(
        self, media_type: str, duration: float
    ) -> None:
        """Record ``duration`` in the histogram for ``media_type`` processing."""

        bucket = self._processing_histogram_bucket(duration)
        key = _redis_key("hist", f"{media_type}_processing")
        await self.r.hincrby(key, bucket, 1)

    async def _record_schedule_delay_histogram(self, duration: float) -> None:
        """Record ``duration`` in the schedule delay histogram."""

        key = _redis_key("hist", "schedule_delay")
        await self.r.hincrby(key, self._schedule_delay_bucket(duration), 1)

    def _processing_histogram_bucket(self, duration: float) -> str:
        """Return the histogram label bucket for ``duration`` seconds."""

        for idx, bound in enumerate(self.processing_histogram_bounds):
            if duration < bound:
                return self.processing_histogram_labels[idx]
        return self.processing_histogram_labels[-1]

    def _schedule_delay_bucket(self, duration: float) -> str:
        """Return the histogram label bucket for schedule delay ``duration``."""

        if duration <= 300:
            return "<=5m"
        if duration <= 1800:
            return "5-30m"
        return ">30m"


stats = MediaStats()
