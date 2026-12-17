import hashlib
import os

import pytest
from fakeredis import FakeStrictRedis
from loguru import logger
from PIL import Image
from telegram_auto_poster.config import CONFIG
from telegram_auto_poster.utils.deduplication import (
    _clear_parsed_hash_cache,
    add_approved_hash,
    calculate_image_hash,
    calculate_video_hash,
    check_and_add_hash,
    deduplication_set_key,
    find_near_duplicate,
    hamming_distance,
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


def test_calculate_video_hash_matches_sha256_multi_chunk(tmp_path):
    """calculate_video_hash via file_digest matches exact SHA-256 across large payloads."""
    payload = os.urandom(128 * 1024 + 137)
    path = tmp_path / "large.mp4"
    path.write_bytes(payload)

    expected = hashlib.sha256(payload).hexdigest()
    assert calculate_video_hash(str(path)) == expected


def test_hex_validation_rejects_signs_prefixes_underscores_and_non_ascii():
    """hamming_distance and find_near_duplicate reject non-canonical int(x, 16) forms."""
    target = "0000000000000000"
    for invalid in (
        "+000000000000001",
        "-000000000000001",
        "0x00000000000001",
        "0X00000000000001",
        "0000_0000_0000_1",
        "000000000000000\u0660",  # Arabic-Indic digit zero
    ):
        assert hamming_distance(target, invalid) is None
        assert find_near_duplicate(target, [invalid], threshold=64) is None
        assert find_near_duplicate(invalid, [target], threshold=64) is None

    # Bytes candidates and mixed case still match cleanly
    assert find_near_duplicate(
        "ABCDEF0000000000", [b"abcdef0000000001"], threshold=2
    ) == ("abcdef0000000001", 1)


def test_is_duplicate_hash_skips_near_scan_for_sha256_video_hashes(fake_redis, mocker):
    """64-char SHA-256 hashes use exact sismember only and skip smembers/scard scans."""
    sha_stored = "a" * 64
    sha_near = "a" * 63 + "b"  # 1 bit away in hex, meaningless for SHA-256
    fake_redis.sadd(deduplication_set_key(), sha_stored)

    smembers_spy = mocker.spy(fake_redis, "smembers")
    scard_spy = mocker.spy(fake_redis, "scard")

    assert is_duplicate_hash(sha_stored, redis_client=fake_redis, threshold=5) is True
    assert is_duplicate_hash(sha_near, redis_client=fake_redis, threshold=5) is False
    assert smembers_spy.call_count == 0
    assert scard_spy.call_count == 0


def test_is_duplicate_hash_caches_parsed_perceptual_hashes_and_invalidates(
    fake_redis, mocker
):
    """Repeated near-duplicate checks reuse cached parsed hashes and refresh on changes."""
    _clear_parsed_hash_cache()
    key = deduplication_set_key()
    fake_redis.sadd(key, "0000000000000000", "f" * 64)

    smembers_spy = mocker.spy(fake_redis, "smembers")

    # First lookup populates the cache (1 smembers call)
    assert (
        is_duplicate_hash("0000000000000001", redis_client=fake_redis, threshold=5)
        is True
    )
    assert smembers_spy.call_count == 1

    # Second lookup with unchanged scard hits the cache (no additional smembers)
    assert (
        is_duplicate_hash("ffffffffffffffff", redis_client=fake_redis, threshold=5)
        is False
    )
    assert smembers_spy.call_count == 1

    # Adding via add_approved_hash invalidates the cache so the new hash is seen
    assert add_approved_hash("fffffffffffffffe", redis_client=fake_redis) is True
    assert (
        is_duplicate_hash("ffffffffffffffff", redis_client=fake_redis, threshold=5)
        is True
    )
    assert smembers_spy.call_count == 2

    # Direct external Redis sadd changes scard and auto-refreshes cache
    fake_redis.sadd(key, "1234567890abcdef")
    assert (
        is_duplicate_hash("1234567890abcdee", redis_client=fake_redis, threshold=2)
        is True
    )
    assert smembers_spy.call_count == 3


def test_is_duplicate_hash_falls_back_when_mock_lacks_integer_scard(mocker):
    """Mocks without integer scard() fall back cleanly to smembers()."""
    mock_redis = mocker.MagicMock()
    mock_redis.exists.return_value = 0
    mock_redis.sismember.return_value = False
    mock_redis.smembers.return_value = {"0000000000000000"}

    assert (
        is_duplicate_hash("0000000000000001", redis_client=mock_redis, threshold=5)
        is True
    )
    mock_redis.smembers.assert_called_once()
