import fakeredis.aioredis
import pytest
import pytest_asyncio
from telegram_auto_poster import config as cfg
from telegram_auto_poster.utils import db
from telegram_auto_poster.utils import stats as stats_mod


@pytest_asyncio.fixture
async def stats_module(monkeypatch):
    """Prepare isolated test environment with fake Redis and clean teardown."""

    orig_config_cache = cfg._CONFIG_CACHE
    orig_sync_client = db._redis_client
    orig_async_client = db._async_redis_client
    orig_async_loop = db._async_redis_client_loop
    orig_stats_instance = stats_mod.MediaStats._instance

    fake_async = fakeredis.aioredis.FakeRedis(decode_responses=True)
    monkeypatch.setenv("REDIS_PREFIX", "telegram_auto_poster_test")
    monkeypatch.setattr(stats_mod, "get_async_redis_client", lambda: fake_async)

    cfg.get_config(refresh=True)
    stats_mod.MediaStats._instance = None
    stats_mod.stats = stats_mod.MediaStats()
    await stats_mod.stats.initialize()

    try:
        yield stats_mod
    finally:
        await fake_async.flushdb()
        cfg._CONFIG_CACHE = orig_config_cache
        db._redis_client = orig_sync_client
        db._async_redis_client = orig_async_client
        db._async_redis_client_loop = orig_async_loop
        stats_mod.MediaStats._instance = orig_stats_instance
        stats_mod.stats = orig_stats_instance or stats_mod.MediaStats()


@pytest.mark.asyncio
async def test_generate_stats_report_format(stats_module, mocker):
    """Test the HTML formatting of the stats report."""

    stats = stats_module.stats
    mocker.patch.object(
        stats,
        "get_performance_metrics",
        new=mocker.AsyncMock(
            return_value={
                "avg_photo_processing_time": 1.0,
                "avg_video_processing_time": 2.0,
                "avg_upload_time": 3.0,
                "avg_download_time": 4.0,
            }
        ),
    )

    report = await stats.generate_stats_report()

    assert isinstance(report, str)
    assert "<b>Statistics Report</b>" in report
    assert "<b>Last 24 Hours:</b>" in report
    assert "<b>Performance Metrics:</b>" in report
    assert "<b>All-Time Totals:</b>" in report
    assert "<i>Last reset:" in report
    assert "📊" in report
    assert "📥" in report
    assert "📈" in report
    assert "✨" in report
    assert "🛑" in report
    assert "🗃️" in report
