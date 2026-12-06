import asyncio

import fakeredis
import pytest
import pytest_asyncio
from telegram_auto_poster.config import CONFIG
from telegram_auto_poster.utils import db


@pytest.fixture(autouse=True)
def reset_db_singletons():
    """Restore module-level Valkey client singletons after each test."""
    orig_sync = db._redis_client
    orig_async = db._async_redis_client
    orig_loop = db._async_redis_client_loop
    yield
    db._redis_client = orig_sync
    db._async_redis_client = orig_async
    db._async_redis_client_loop = orig_loop


@pytest_asyncio.fixture
async def mock_async_redis(mocker):
    mocker.patch(
        "telegram_auto_poster.utils.db.AsyncValkey", fakeredis.aioredis.FakeRedis
    )
    mocker.patch.object(CONFIG.valkey.password, "get_secret_value", return_value=None)
    db._async_redis_client = None
    db._async_redis_client_loop = None
    client = db.get_async_redis_client()
    await client.flushdb()
    yield client
    await client.flushdb()


@pytest.mark.asyncio
async def test_batch_counter(mock_async_redis):
    assert await db.get_batch_count() == 0
    assert await db.increment_batch_count() == 1
    assert await db.increment_batch_count(2) == 3
    assert await db.decrement_batch_count(1) == 2
    assert await db.get_batch_count() == 2


@pytest.mark.asyncio
async def test_decrement_batch_clamped_to_zero(mock_async_redis):
    assert await db.get_batch_count() == 0
    assert await db.decrement_batch_count(5) == 0


@pytest.mark.asyncio
async def test_decrement_batch_uses_lua_eval_when_supported(mocker):
    fake_client = mocker.AsyncMock()
    fake_client.eval = mocker.AsyncMock(return_value=4)
    mocker.patch(
        "telegram_auto_poster.utils.db.get_async_redis_client", return_value=fake_client
    )

    assert await db.decrement_batch_count(2) == 4
    fake_client.eval.assert_awaited_once()


def test_get_async_redis_client_recreates_across_event_loops(mocker):
    mocker.patch(
        "telegram_auto_poster.utils.db.AsyncValkey", fakeredis.aioredis.FakeRedis
    )
    mocker.patch.object(CONFIG.valkey.password, "get_secret_value", return_value=None)
    db._async_redis_client = None
    db._async_redis_client_loop = None

    async def grab():
        c1 = db.get_async_redis_client()
        c2 = db.get_async_redis_client()
        assert c1 is c2
        return c1

    first_client = asyncio.run(grab())
    second_client = asyncio.run(grab())
    assert first_client is not second_client


def test_get_redis_client_flushes_between_calls(mocker):
    mocker.patch("telegram_auto_poster.utils.db.Valkey", fakeredis.FakeRedis)
    mocker.patch.object(CONFIG.valkey.password, "get_secret_value", return_value=None)
    db._redis_client = None
    client = db.get_redis_client()
    client.set("foo", "1")
    client = db.get_redis_client()
    assert client.get("foo") is None


def test_get_redis_client_imports_valkey(mocker):
    mocker.patch("valkey.Valkey", fakeredis.FakeRedis)
    mocker.patch.object(CONFIG.valkey.password, "get_secret_value", return_value=None)
    db._redis_client = None
    mocker.patch.object(db, "Valkey", None)
    client = db.get_redis_client()
    assert isinstance(client, fakeredis.FakeRedis)


def test_schedule_roundtrip(mocker):
    fake = fakeredis.FakeRedis(decode_responses=True)
    mocker.patch("telegram_auto_poster.utils.db.get_redis_client", return_value=fake)
    db.add_scheduled_post(100, "foo")
    db.add_scheduled_post(200, "bar")
    db.add_scheduled_post(300, "baz")
    assert db.get_scheduled_posts() == [
        ("foo", 100.0),
        ("bar", 200.0),
        ("baz", 300.0),
    ]
    assert db.get_scheduled_posts(offset=1, limit=None) == [
        ("bar", 200.0),
        ("baz", 300.0),
    ]
    assert db.get_scheduled_posts(offset=0, limit=0) == []
    assert db.get_scheduled_posts(offset=-1) == []
    assert db.get_scheduled_time("foo") == 100
    db.remove_scheduled_post("foo")
    assert db.get_scheduled_time("foo") is None


@pytest.mark.asyncio
async def test_get_expired_trashed_posts_does_not_remove_entries(mock_async_redis):
    await db.add_trashed_post("trash/photos/expired.jpg", 100)
    await db.add_trashed_post("trash/photos/future.jpg", 500)

    expired_first = await db.get_expired_trashed_posts(now=200)
    expired_second = await db.get_expired_trashed_posts(now=200)

    assert expired_first == ["trash/photos/expired.jpg"]
    assert expired_second == ["trash/photos/expired.jpg"]
    await db.remove_trashed_post("trash/photos/expired.jpg")
    assert await db.get_expired_trashed_posts(now=200) == []


@pytest.mark.asyncio
async def test_event_history_roundtrip(mock_async_redis):
    entry_one = {"action": "ok", "timestamp": "2024-01-01T00:00:00+00:00"}
    entry_two = {"action": "push", "timestamp": "2024-01-02T00:00:00+00:00"}

    await db.add_event_history_entry(entry_one, max_length=2)
    await db.add_event_history_entry(entry_two, max_length=2)

    events = await db.get_event_history()
    assert len(events) == 2
    # Newest entry should come first
    assert events[0]["action"] == "push"
    assert events[1]["action"] == "ok"


@pytest.mark.asyncio
async def test_clear_event_history(mock_async_redis):
    entry = {"action": "queued", "timestamp": "2024-01-01T00:00:00+00:00"}
    await db.add_event_history_entry(entry)

    await db.clear_event_history()

    events = await db.get_event_history()
    assert events == []
