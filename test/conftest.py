import atexit
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

import fakeredis
import fakeredis.aioredis
import miniopy_async
import pytest
import valkey
import valkey.asyncio

_FAKE_SYNC_SERVER = fakeredis.FakeServer()
_FAKE_ASYNC_SERVER = fakeredis.FakeServer()


def _make_fake_sync_redis(*_args, **_kwargs):
    return fakeredis.FakeRedis(server=_FAKE_SYNC_SERVER, decode_responses=True)


def _make_fake_async_redis(*_args, **_kwargs):
    return fakeredis.aioredis.FakeRedis(
        server=_FAKE_ASYNC_SERVER, decode_responses=True
    )


valkey.Valkey = _make_fake_sync_redis
valkey.asyncio.Valkey = _make_fake_async_redis


class DummyMinio(miniopy_async.Minio):
    """Offline MinIO client stub keeping real miniopy_async modules intact."""

    async def bucket_exists(self, *args, **kwargs):
        return True

    async def make_bucket(self, *args, **kwargs):
        return None

    async def fput_object(self, *args, **kwargs):
        return None

    async def fget_object(self, *args, **kwargs):
        return None

    async def get_object(self, *args, **kwargs):
        async def _read():
            return b""

        async def _close():
            return None

        async def _release():
            return None

        return SimpleNamespace(read=_read, close=_close, release_conn=_release)

    async def remove_object(self, *args, **kwargs):
        return None

    async def stat_object(self, *args, **kwargs):
        return SimpleNamespace(metadata={})

    async def copy_object(self, *args, **kwargs):
        return None

    async def presigned_get_object(
        self, bucket_name, object_name, *args, change_host=None, **kwargs
    ):
        url = getattr(self._base_url, "_url", None)
        default_base = url.geturl() if url is not None else "http://localhost:9000"
        base = (change_host or default_base).rstrip("/")
        return f"{base}/{bucket_name}/{object_name}"

    async def list_objects(self, *args, **kwargs):
        if False:
            yield


# Patch only the client constructor so real miniopy_async error and config types stay active
miniopy_async.Minio = DummyMinio

# Prepare minimal configuration for tests in an isolated per-process temp file
CONFIG_CONTENT = """
[Telegram]
api_id = 1
api_hash = test
username = test
target_channels = @test
[Bot]
bot_token = token
bot_username = bot
bot_chat_id = 1
[Chats]
selected_chats = @test1,@test2
luba_chat = @luba
[Web]
session_secret = secret
"""


def _create_temp_config() -> Path:
    with tempfile.NamedTemporaryFile(
        mode="w",
        prefix=f"tap_test_config_{os.getpid()}_",
        suffix=".ini",
        encoding="utf-8",
        delete=False,
    ) as tmp:
        tmp.write(CONFIG_CONTENT)
        path = Path(tmp.name)

    def _cleanup() -> None:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass

    atexit.register(_cleanup)
    return path


config_path = _create_temp_config()
os.environ.setdefault("CONFIG_PATH", str(config_path))
os.environ.setdefault("MINIO_HOST", "localhost")
os.environ.setdefault("MINIO_PORT", "9000")
os.environ.setdefault("MINIO_ACCESS_KEY", "minio")
os.environ.setdefault("MINIO_SECRET_KEY", "minio")
os.environ.setdefault("VALKEY_HOST", "localhost")
os.environ.setdefault("VALKEY_PORT", "6379")
os.environ.setdefault("VALKEY_PASS", "redis")


def _flush_fakeredis_client(client: object) -> None:
    if client is None or not client.__class__.__module__.startswith("fakeredis"):
        return
    conn_pool = getattr(client, "connection_pool", None)
    server = getattr(conn_pool, "server", None)
    if server is not None:
        fakeredis.FakeRedis(server=server).flushall()


@pytest.fixture(autouse=True)
def reset_global_state():
    """Reset FakeRedis stores, Valkey singletons, and config cache around each test."""
    orig_config_mod = sys.modules.get("telegram_auto_poster.config")

    def _reset() -> None:
        fakeredis.FakeRedis(server=_FAKE_SYNC_SERVER).flushall()
        fakeredis.FakeRedis(server=_FAKE_ASYNC_SERVER).flushall()

        db_mod = sys.modules.get("telegram_auto_poster.utils.db")
        if db_mod is not None:
            for attr in ("_redis_client", "_async_redis_client"):
                _flush_fakeredis_client(getattr(db_mod, attr, None))
                setattr(db_mod, attr, None)

        stats_mod = sys.modules.get("telegram_auto_poster.utils.stats")
        if stats_mod is not None and db_mod is not None:
            inst = getattr(stats_mod.MediaStats, "_instance", None)
            if inst is not None:
                _flush_fakeredis_client(getattr(inst, "r", None))
                inst.r = db_mod.get_async_redis_client()

        current_config_mod = sys.modules.get("telegram_auto_poster.config")
        if current_config_mod is not None:
            current_config_mod._CONFIG_CACHE = None
        if orig_config_mod is not None:
            if sys.modules.get("telegram_auto_poster.config") is not orig_config_mod:
                sys.modules["telegram_auto_poster.config"] = orig_config_mod
            pkg = sys.modules.get("telegram_auto_poster")
            if pkg is not None and getattr(pkg, "config", None) is not orig_config_mod:
                setattr(pkg, "config", orig_config_mod)
            orig_config_mod._CONFIG_CACHE = None
            target_config_mod = orig_config_mod
        else:
            target_config_mod = current_config_mod

        if (
            target_config_mod is not None
            and Path(os.environ.get("CONFIG_PATH", "")).is_file()
        ):
            target_config_mod.get_config(refresh=True)

    _reset()
    try:
        yield
    finally:
        _reset()


@pytest.fixture
def mock_config(mocker):
    """Fixture to mock config loading with a deterministic test Config."""
    import telegram_auto_poster.config as config_module
    from telegram_auto_poster.config import (
        BotConfig,
        ChatsConfig,
        Config,
        TelegramConfig,
        WebConfig,
    )

    test_config = Config(
        telegram=TelegramConfig(
            api_id=1,
            api_hash="test",
            username="test",
            target_channels=["@test"],
        ),
        bot=BotConfig(
            bot_token="token",
            bot_username="bot",
            bot_chat_id=1,
            admin_ids=[1],
        ),
        web=WebConfig(session_secret="secret"),
        chats=ChatsConfig(
            selected_chats=["@test1", "@test2"],
            luba_chat="@luba",
        ),
    )

    config_module._CONFIG_CACHE = None
    mocker.patch(
        "telegram_auto_poster.config.load_config",
        return_value=test_config,
    )
    try:
        yield test_config
    finally:
        config_module._CONFIG_CACHE = None
