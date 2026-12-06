import os

import pytest
from fakeredis import FakeStrictRedis
from loguru import logger
from PIL import Image
from telegram_auto_poster.config import CONFIG
from telegram_auto_poster.utils.deduplication import (
    add_approved_hash,
    calculate_image_hash,
    calculate_video_hash,
    check_and_add_hash,
    deduplication_set_key,
    is_duplicate_hash,
)


@pytest.fixture
def fake_redis():
    """Fixture to mock redis client"""
    return FakeStrictRedis(decode_responses=True)


@pytest.fixture
def sample_image(tmpdir):
    """Fixture to create a sample image file"""
    img = Image.new("RGB", (100, 100), color="red")
    path = os.path.join(tmpdir, "sample.jpg")
    img.save(path)
    return path


@pytest.fixture
def sample_video(tmpdir):
    """Fixture to create a sample video file"""
    path = os.path.join(tmpdir, "sample.mp4")
    with open(path, "wb") as f:
        f.write(os.urandom(1024))
    return path


def test_calculate_image_hash(sample_image):
    """Test that image hash is calculated correctly"""
    image_hash = calculate_image_hash(sample_image)
    assert image_hash is not None
    assert isinstance(image_hash, str)
    assert len(image_hash) == 16  # phash is 16 chars


def test_calculate_video_hash(sample_video):
    """Test that video hash is calculated correctly"""
    video_hash = calculate_video_hash(sample_video)
    assert video_hash is not None
    assert isinstance(video_hash, str)
    assert len(video_hash) == 64  # sha256 is 64 chars


def test_check_and_add_hash(fake_redis):
    """Test adding a hash and checking for duplicates"""
    media_hash = "test_hash_atomic"

    # First time, it's not a duplicate, so it should be added and return True
    assert check_and_add_hash(media_hash, redis_client=fake_redis) is True

    # Second time, it is a duplicate, so it should not be added and return False
    assert check_and_add_hash(media_hash, redis_client=fake_redis) is False


def test_check_and_add_with_empty_hash(fake_redis):
    """Test that check_and_add_hash returns True for empty hash"""
    assert check_and_add_hash(None, redis_client=fake_redis) is True
    assert check_and_add_hash("", redis_client=fake_redis) is True
    # Ensure nothing was added to the set
    assert fake_redis.scard(deduplication_set_key()) == 0


def test_add_approved_hash(fake_redis):
    """Test adding a hash to the approved set"""
    media_hash = "test_hash_new"
    # First time, it's not a duplicate, so it should be added and return True
    assert add_approved_hash(media_hash, redis_client=fake_redis) is True
    # Check that it was added
    assert fake_redis.sismember(deduplication_set_key(), media_hash)
    # Second time, it is a duplicate, so it should not be added and return False
    assert add_approved_hash(media_hash, redis_client=fake_redis) is False


def test_add_approved_hash_empty(fake_redis):
    """Test adding an empty hash to the approved set"""
    assert add_approved_hash(None, redis_client=fake_redis) is True
    assert add_approved_hash("", redis_client=fake_redis) is True
    assert fake_redis.scard(deduplication_set_key()) == 0


def test_is_duplicate_hash(fake_redis):
    """Test checking for a duplicate hash"""
    media_hash = "test_hash_duplicate"
    # Not a duplicate yet
    assert is_duplicate_hash(media_hash, redis_client=fake_redis) is False
    # Add it
    fake_redis.sadd(deduplication_set_key(), media_hash)
    # Now it's a duplicate
    assert is_duplicate_hash(media_hash, redis_client=fake_redis) is True


def test_is_duplicate_hash_empty(fake_redis):
    """Test checking for an empty duplicate hash"""
    assert is_duplicate_hash(None, redis_client=fake_redis) is False
    assert is_duplicate_hash("", redis_client=fake_redis) is False


def test_is_duplicate_hash_redis_error(mocker):
    """Test is_duplicate_hash with redis error"""
    mock_redis = mocker.MagicMock()
    mock_redis.sismember.side_effect = Exception("Redis is down")
    media_hash = "test_hash_error"
    logs = []
    sink_id = logger.add(logs.append, level="ERROR")
    try:
        assert is_duplicate_hash(media_hash, redis_client=mock_redis) is False
        assert len(logs) == 1
        assert "Could not check hash" in logs[0]
    finally:
        logger.remove(sink_id)


def test_add_approved_hash_redis_error(mocker):
    """Test add_approved_hash with redis error"""
    mock_redis = mocker.MagicMock()
    mock_redis.sadd.side_effect = Exception("Redis is down")
    media_hash = "test_hash_error_add"
    logs = []
    sink_id = logger.add(logs.append, level="ERROR")
    try:
        assert add_approved_hash(media_hash, redis_client=mock_redis) is False
        assert len(logs) == 1
        assert "Could not add hash" in logs[0]
    finally:
        logger.remove(sink_id)


def test_deduplication_set_key_uses_config_prefix(monkeypatch):
    """Deduplication key should follow configured valkey prefix."""
    monkeypatch.setattr(CONFIG.valkey, "prefix", "custom_prefix")
    assert deduplication_set_key() == "custom_prefix:dedup:media_hashes"

    monkeypatch.setattr(CONFIG.valkey, "prefix", "")
    assert deduplication_set_key() == "dedup:media_hashes"


def test_is_duplicate_hash_migrates_legacy_key(fake_redis, monkeypatch):
    """Legacy deduplication data should be moved to the configured key via renamenx."""
    monkeypatch.setattr(CONFIG.valkey, "prefix", "custom_prefix")
    legacy_key = "telegram_auto_poster:media_hashes"
    fake_redis.sadd(legacy_key, "legacy_hash")

    assert is_duplicate_hash("legacy_hash", redis_client=fake_redis) is True
    assert fake_redis.sismember("custom_prefix:dedup:media_hashes", "legacy_hash")
    assert not fake_redis.exists(legacy_key)


def test_legacy_migration_does_not_overwrite_existing_new_key(fake_redis, monkeypatch):
    """Atomic renamenx must preserve existing entries in the target key."""
    monkeypatch.setattr(CONFIG.valkey, "prefix", "custom_prefix")
    legacy_key = "telegram_auto_poster:media_hashes"
    new_key = "custom_prefix:dedup:media_hashes"
    fake_redis.sadd(legacy_key, "old_hash")
    fake_redis.sadd(new_key, "existing_hash")

    assert is_duplicate_hash("existing_hash", redis_client=fake_redis) is True
    assert fake_redis.sismember(new_key, "existing_hash")


def test_calculate_image_hash_closes_file_handle(tmp_path):
    """Image handle must be closed so the file can be removed immediately on Windows."""
    img = Image.new("RGB", (32, 32), color="blue")
    path = tmp_path / "closable.jpg"
    img.save(path)

    assert calculate_image_hash(str(path)) is not None
    os.unlink(path)
    assert not path.exists()
