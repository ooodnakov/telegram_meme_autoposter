import datetime

import fakeredis.aioredis
import pytest
import pytest_asyncio
from telegram_auto_poster.utils.db import _redis_key, _redis_meta_key
from telegram_auto_poster.utils.stats import MediaStats


@pytest_asyncio.fixture
async def stats_instance(mocker):
    fake = fakeredis.aioredis.FakeRedis(decode_responses=True)
    mocker.patch(
        "telegram_auto_poster.utils.stats.get_async_redis_client", return_value=fake
    )
    MediaStats._instance = None
    inst = MediaStats()
    await inst.r.flushdb()
    yield inst
    await inst.r.flushdb()
    MediaStats._instance = None


@pytest.mark.asyncio
async def test_leaderboard(stats_instance):
    await stats_instance.record_submission("alice")
    await stats_instance.record_submission("alice")
    await stats_instance.record_submission("bob")
    await stats_instance.record_approved("photo", source="alice")
    await stats_instance.record_rejected("video", source="bob")
    lb = await stats_instance.get_leaderboard()
    assert lb["submissions"][0]["source"] == "alice"
    assert lb["submissions"][0]["submissions"] == 2
    assert lb["approved"][0]["source"] == "alice"
    assert lb["rejected"][0]["source"] == "bob"


@pytest.mark.asyncio
async def test_rates(stats_instance):
    daily = {
        "photos_processed": 5,
        "videos_processed": 5,
        "photos_approved": 3,
        "videos_approved": 2,
        "media_received": 10,
        "processing_errors": 1,
        "storage_errors": 1,
        "telegram_errors": 0,
    }
    assert await stats_instance.get_success_rate_24h(daily) == pytest.approx(80.0)

    await stats_instance._increment("photos_processed", scope="total", count=10)
    await stats_instance._increment("photos_approved", scope="total", count=7)
    await stats_instance._increment("videos_approved", scope="total", count=1)
    assert await stats_instance.get_approval_rate_total() == pytest.approx(80.0)


@pytest.mark.asyncio
async def test_get_busiest_hour(stats_instance):
    await stats_instance.r.set(_redis_key("hourly", "2"), 3)
    await stats_instance.r.set(_redis_key("hourly", "5"), 7)
    assert await stats_instance.get_busiest_hour() == (5, 7)


@pytest.mark.asyncio
async def test_generate_stats_report_sections(stats_instance):
    for name in ("photos_processed", "videos_processed"):
        await stats_instance._increment(name)
        await stats_instance._increment(name, scope="total")

    await stats_instance._record_duration("photo_processing", 1.2)
    await stats_instance._record_duration("upload", 0.5)

    report = await stats_instance.generate_stats_report()

    assert "<b>Last 24 Hours:</b>" in report
    assert "<b>Performance Metrics:</b>" in report
    assert "<b>All-Time Totals:</b>" in report
    assert report.count("<b>Photos Processed:</b> 1") == 2
    assert report.count("<b>Videos Processed:</b> 1") == 2
    assert "<b>Avg Photo Processing:</b> 1.20s" in report
    assert "<b>Avg Upload:</b> 0.50s" in report


@pytest.mark.asyncio
async def test_reset_daily_stats_clears_counters(stats_instance):
    for name in stats_instance.names:
        await stats_instance._increment(name)
    await stats_instance.r.set(_redis_key("hourly", "1"), 5)
    await stats_instance.r.set(_redis_meta_key(), "old-dummy-value")
    old_meta = await stats_instance.r.get(_redis_meta_key())

    await stats_instance.reset_daily_stats()

    for name in stats_instance.names:
        assert await stats_instance.r.get(_redis_key("daily", name)) == "0"
    for hour in range(24):
        assert await stats_instance.r.get(_redis_key("hourly", str(hour))) is None

    new_meta = await stats_instance.r.get(_redis_meta_key())
    assert new_meta and new_meta != old_meta


@pytest.mark.asyncio
async def test_force_save_swallows_errors(stats_instance, mocker):
    mock_bgsave = mocker.AsyncMock(side_effect=Exception("boom"))
    mocker.patch.object(stats_instance.r, "bgsave", mock_bgsave)

    await stats_instance.force_save()

    mock_bgsave.assert_awaited_once()


@pytest.mark.asyncio
async def test_initialize_is_idempotent_and_lazy(mocker):
    fake = fakeredis.aioredis.FakeRedis(decode_responses=True)
    mocker.patch(
        "telegram_auto_poster.utils.stats.get_async_redis_client", return_value=fake
    )
    orig = MediaStats._instance
    try:
        MediaStats._instance = None
        inst = MediaStats()
        # No Valkey keys created merely by instantiating MediaStats
        assert await fake.get(_redis_meta_key()) is None

        await inst.initialize()
        first_meta = await fake.get(_redis_meta_key())
        assert first_meta is not None

        # Calling initialize again is an idempotent no-op
        await inst.initialize()
        assert await fake.get(_redis_meta_key()) == first_meta
    finally:
        await fake.flushdb()
        MediaStats._instance = orig


@pytest.mark.asyncio
async def test_success_rate_clamped_and_limit_zero_guards(stats_instance):
    await stats_instance.record_submission("alice")
    await stats_instance.record_approved("photo", source="alice")

    assert await stats_instance.get_source_acceptance(limit=0) == []
    assert await stats_instance.get_source_acceptance(limit=-5) == []
    assert await stats_instance.get_leaderboard(limit=0) == {
        "submissions": [],
        "approved": [],
        "rejected": [],
    }

    daily = {
        "media_received": 2,
        "processing_errors": 5,
        "storage_errors": 1,
        "telegram_errors": 0,
    }
    assert await stats_instance.get_success_rate_24h(daily) == 0.0
    assert (
        await stats_instance.get_success_rate_24h(
            {
                "media_received": 0,
                "processing_errors": 1,
                "storage_errors": 0,
                "telegram_errors": 0,
            }
        )
        == 0.0
    )
    assert (
        await stats_instance.get_success_rate_24h(
            {
                "media_received": 0,
                "processing_errors": 0,
                "storage_errors": 0,
                "telegram_errors": 0,
            }
        )
        == 100.0
    )


def test_stats_r_setter_preserves_dynamic_loop_safe_delegation(mocker):
    from telegram_auto_poster.utils import db as db_mod

    orig_inst = MediaStats._instance
    orig_client = db_mod._async_redis_client
    orig_loop = db_mod._async_redis_client_loop
    try:
        fake_global = fakeredis.aioredis.FakeRedis(decode_responses=True)
        fake_custom = fakeredis.aioredis.FakeRedis(decode_responses=True)
        db_mod._async_redis_client = fake_global
        db_mod._async_redis_client_loop = None
        MediaStats._instance = None
        inst = MediaStats()

        # Assigning the shared db client clears _r_override so dynamic delegation stays active
        inst.r = fake_global
        assert inst._r_override is None

        # Assigning a distinct custom client stores the override
        inst.r = fake_custom
        assert inst._r_override is fake_custom
        assert inst.r is fake_custom

        # Re-assigning the shared db client clears the override again
        inst.r = fake_global
        assert inst._r_override is None
    finally:
        MediaStats._instance = orig_inst
        db_mod._async_redis_client = orig_client
        db_mod._async_redis_client_loop = orig_loop


@pytest.mark.asyncio
async def test_record_published_and_scheduled_accept_naive_datetimes(stats_instance):
    naive_created = datetime.datetime(2026, 3, 1, 10, 0)
    scheduled_for = datetime.datetime(2026, 3, 1, 12, 0, tzinfo=datetime.UTC)
    naive_published = datetime.datetime(2026, 3, 1, 12, 2)

    await stats_instance.record_scheduled(scheduled_for, created_at=naive_created)
    await stats_instance.record_post_published(
        1, timestamp=naive_published, scheduled_for=scheduled_for
    )

    health = await stats_instance.get_schedule_health()
    assert health["avg_schedule_lead_hours"] == pytest.approx(2.0)
    assert health["avg_schedule_delay_minutes"] == pytest.approx(2.0)


@pytest.mark.asyncio
async def test_daily_stats_midnight_reset_is_atomic(stats_instance, mocker):
    yesterday = datetime.datetime(2026, 3, 8, 12, 0, tzinfo=datetime.UTC)
    today = datetime.datetime(2026, 3, 9, 0, 5, tzinfo=datetime.UTC)
    await stats_instance.r.set(_redis_meta_key(), yesterday.isoformat())
    await stats_instance._increment("media_received", count=4)
    mocker.patch("telegram_auto_poster.utils.stats.now_utc", return_value=today)

    first = await stats_instance.get_daily_stats(reset_if_new_day=True)
    assert first["media_received"] == 0

    # Simulate an increment right after reset and a concurrent caller observing old meta
    await stats_instance._increment("media_received", count=2)
    await stats_instance.r.set(_redis_meta_key(), yesterday.isoformat())
    second = await stats_instance.get_daily_stats(reset_if_new_day=True)
    assert second["media_received"] == 2


@pytest.mark.asyncio
async def test_suggestion_and_decision_stats_persist(stats_instance):
    await stats_instance.record_submission("alice")
    await stats_instance.record_approved("photo", source="alice")
    await stats_instance.record_rejected("video", source="alice")

    subs_key = _redis_key("leaderboard", "submissions")
    appr_key = _redis_key("leaderboard", "approved")
    rej_key = _redis_key("leaderboard", "rejected")

    assert await stats_instance.r.zscore(subs_key, "alice") == 1.0
    assert await stats_instance.r.zscore(appr_key, "alice") == 1.0
    assert await stats_instance.r.zscore(rej_key, "alice") == 1.0

    MediaStats._instance = None
    new_instance = MediaStats()
    assert await new_instance.r.zscore(subs_key, "alice") == 1.0
    assert await new_instance.r.zscore(appr_key, "alice") == 1.0
    assert await new_instance.r.zscore(rej_key, "alice") == 1.0


@pytest.mark.asyncio
async def test_reset_leaderboard_clears_data(stats_instance):
    await stats_instance.record_submission("alice")
    await stats_instance.record_approved("photo", source="alice")
    await stats_instance.record_rejected("video", source="alice")

    await stats_instance.reset_leaderboard()

    for key in (
        _redis_key("leaderboard", "submissions"),
        _redis_key("leaderboard", "approved"),
        _redis_key("leaderboard", "rejected"),
    ):
        assert await stats_instance.r.exists(key) == 0


@pytest.mark.asyncio
async def test_activity_series_and_schedule_metrics(stats_instance, mocker):
    fixed_now = datetime.datetime(2026, 3, 9, 14, 30, tzinfo=datetime.UTC)
    mocker.patch("telegram_auto_poster.utils.stats.now_utc", return_value=fixed_now)
    scheduled_for = fixed_now + datetime.timedelta(hours=2)

    await stats_instance.record_received("photo")
    await stats_instance.record_processed("photo", 1.5)
    await stats_instance.record_approved("photo", source="alice")
    await stats_instance.record_rejected("video", source="alice")
    await stats_instance.record_scheduled(scheduled_for)
    await stats_instance.record_scheduled(scheduled_for, is_reschedule=True)
    await stats_instance.record_unscheduled()
    await stats_instance.record_post_published(3, scheduled_for=scheduled_for)

    activity = (await stats_instance.get_activity_series(days=1))[0]
    assert activity["received"] == 1
    assert activity["processed"] == 1
    assert activity["approved"] == 1
    assert activity["rejected"] == 1
    assert activity["published"] == 1
    assert activity["deliveries"] == 3
    assert activity["scheduled"] == 1
    assert activity["rescheduled"] == 1
    assert activity["unscheduled"] == 1

    hourly = await stats_instance.get_hourly_activity()
    current_hour = fixed_now.hour
    assert hourly[current_hour]["approved"] == 1
    assert hourly[current_hour]["rejected"] == 1
    assert hourly[current_hour]["published"] == 1

    posts = await stats_instance.get_daily_post_counts(days=1)
    assert posts[0]["count"] == 1

    schedule_health = await stats_instance.get_schedule_health()
    assert schedule_health["avg_schedule_lead_hours"] > 0
    assert schedule_health["scheduled_publish_count"] == 1
    assert schedule_health["on_time_publish_rate"] == pytest.approx(100.0)

    delay_distribution = await stats_instance.get_schedule_delay_distribution()
    assert delay_distribution[0] == {"label": "<=5m", "count": 1}


@pytest.mark.asyncio
async def test_record_filtered_ad_updates_daily_total_and_report(stats_instance):
    initial_daily = await stats_instance.get_daily_stats(reset_if_new_day=False)
    initial_total = await stats_instance.get_total_stats()
    assert initial_daily["filtered_ads"] == 0
    assert initial_total["filtered_ads"] == 0

    await stats_instance.record_filtered_ad(source="@spam_channel")
    await stats_instance.record_filtered_ad()

    daily = await stats_instance.get_daily_stats(reset_if_new_day=False)
    total = await stats_instance.get_total_stats()
    assert daily["filtered_ads"] == 2
    assert total["filtered_ads"] == 2

    report = await stats_instance.generate_stats_report(reset_daily=False)
    assert "<b>Filtered Ads:</b> 2" in report

    await stats_instance.reset_daily_stats()
    daily_after_reset = await stats_instance.get_daily_stats(reset_if_new_day=False)
    total_after_reset = await stats_instance.get_total_stats()
    assert daily_after_reset["filtered_ads"] == 0
    assert total_after_reset["filtered_ads"] == 2


@pytest.mark.asyncio
async def test_write_methods_batch_into_single_pipeline_rtt(stats_instance, mocker):
    """Multi-command stats writes should each execute via a single pipeline RTT."""
    fixed_now = datetime.datetime(2026, 3, 9, 14, 30, tzinfo=datetime.UTC)
    mocker.patch("telegram_auto_poster.utils.stats.now_utc", return_value=fixed_now)
    scheduled_for = fixed_now + datetime.timedelta(hours=1)

    orig_pipeline = stats_instance.r.pipeline
    pipeline_executes = 0
    pipeline_calls = 0

    def tracked_pipeline(*args, **kwargs):
        nonlocal pipeline_calls
        pipeline_calls += 1
        pipe = orig_pipeline(*args, **kwargs)
        orig_execute = pipe.execute

        async def wrapped_execute(*e_args, **e_kwargs):
            nonlocal pipeline_executes
            pipeline_executes += 1
            return await orig_execute(*e_args, **e_kwargs)

        pipe.execute = wrapped_execute
        return pipe

    mocker.patch.object(stats_instance.r, "pipeline", side_effect=tracked_pipeline)
    direct_incrby = mocker.spy(stats_instance.r, "incrby")
    direct_hincrby = mocker.spy(stats_instance.r, "hincrby")
    direct_setnx = mocker.spy(stats_instance.r, "setnx")

    operations = [
        stats_instance._init(),
        stats_instance.record_received("photo"),
        stats_instance.record_processed("video", 2.5),
        stats_instance.record_approved("photo", source="alice", count=2),
        stats_instance.record_post_published(3, scheduled_for=scheduled_for),
        stats_instance.record_rejected("video", source="bob"),
        stats_instance.record_scheduled(scheduled_for),
        stats_instance.record_added_to_batch("photo"),
        stats_instance.record_error("storage", "disk full"),
        stats_instance.record_storage_operation("list", 0.25),
    ]
    for idx, coro in enumerate(operations, start=1):
        await coro
        assert pipeline_calls == idx
        assert pipeline_executes == idx

    assert direct_incrby.call_count == 0
    assert direct_hincrby.call_count == 0
    assert direct_setnx.call_count == 0

    daily = await stats_instance.get_daily_stats(reset_if_new_day=False)
    assert daily["photos_received"] == 1
    assert daily["videos_processed"] == 1
    assert daily["photos_approved"] == 2
    assert daily["videos_rejected"] == 1
    assert daily["publish_events"] == 1
    assert daily["channel_deliveries"] == 3
    assert daily["scheduled_posts"] == 1
    assert daily["photos_added_to_batch"] == 1
    assert daily["storage_errors"] == 1
    assert daily["list_operations"] == 1


@pytest.mark.asyncio
async def test_write_methods_fallback_without_pipeline(mocker):
    """Stats writes gracefully fall back to sequential awaits when client lacks pipeline()."""

    class MinimalAsyncRedis:
        def __init__(self) -> None:
            self.kv: dict[str, str] = {}
            self.hashes: dict[str, dict[str, int]] = {}
            self.zsets: dict[str, dict[str, float]] = {}

        async def setnx(self, key: str, value: object) -> int:
            if key not in self.kv:
                self.kv[key] = str(value)
                return 1
            return 0

        async def incrby(self, key: str, amount: int = 1) -> int:
            val = int(self.kv.get(key, "0")) + int(amount)
            self.kv[key] = str(val)
            return val

        async def incrbyfloat(self, key: str, amount: float = 1.0) -> float:
            val = float(self.kv.get(key, "0")) + float(amount)
            self.kv[key] = str(val)
            return val

        async def hincrby(self, key: str, field: str, amount: int = 1) -> int:
            bucket = self.hashes.setdefault(key, {})
            bucket[field] = bucket.get(field, 0) + int(amount)
            return bucket[field]

        async def zincrby(self, key: str, amount: float, member: str) -> float:
            zset = self.zsets.setdefault(key, {})
            zset[member] = zset.get(member, 0.0) + float(amount)
            return zset[member]

        async def persist(self, key: str) -> int:
            return 1

    minimal = MinimalAsyncRedis()
    orig_inst = MediaStats._instance
    try:
        MediaStats._instance = None
        inst = MediaStats()
        inst.r = minimal  # type: ignore[assignment]

        await inst.initialize()
        await inst.record_received("photo")
        await inst.record_processed("photo", 0.5)
        await inst.record_approved("photo", source="alice")
        await inst.record_error("processing", "oops")
        await inst.record_storage_operation("list", 0.1)

        assert int(minimal.kv[_redis_key("daily", "photos_received")]) == 1
        assert int(minimal.kv[_redis_key("total", "photos_processed")]) == 1
        assert int(minimal.kv[_redis_key("daily", "photos_approved")]) == 1
        assert int(minimal.kv[_redis_key("daily", "processing_errors")]) == 1
        assert int(minimal.kv[_redis_key("daily", "list_operations")]) == 1
        assert minimal.zsets[_redis_key("leaderboard", "approved")]["alice"] == 1.0
    finally:
        MediaStats._instance = orig_inst
