"""Unit tests for Hamming-distance near-duplicate detection."""

from __future__ import annotations

from fakeredis import FakeStrictRedis
from telegram_auto_poster.utils.deduplication import (
    check_and_add_hash,
    deduplication_set_key,
    find_near_duplicate,
    hamming_distance,
    is_duplicate_hash,
)


def test_hamming_distance_valid_and_invalid_inputs() -> None:
    assert hamming_distance("0000000000000000", "0000000000000000") == 0
    assert hamming_distance("0000000000000000", "000000000000000f") == 4
    assert hamming_distance("ABCD1234EF000000", "abcd1234ef000001") == 1

    # Incompatible lengths (e.g., 16-char phash vs 64-char sha256)
    assert hamming_distance("0" * 16, "0" * 64) is None
    assert hamming_distance("", "0" * 16) is None
    assert hamming_distance("zzzzzzzzzzzzzzzz", "0" * 16) is None
    assert hamming_distance("+000000000000001", "0" * 16) is None
    assert hamming_distance(None, "0" * 16) is None  # type: ignore[arg-type]


def test_find_near_duplicate_picks_closest_within_threshold() -> None:
    corpus = [
        "0" * 64,  # incompatible length
        "00000000000000ff",  # 8 bits away
        "0000000000000007",  # 3 bits away
        "0000000000000001",  # 1 bit away
    ]
    match = find_near_duplicate("0000000000000000", corpus, threshold=5)
    assert match == ("0000000000000001", 1)

    assert (
        find_near_duplicate("00000000000000ff", ["0000000000000000"], threshold=5)
        is None
    )
    assert find_near_duplicate("0000000000000000", corpus, threshold=-1) is None


def test_is_duplicate_hash_near_match_with_threshold() -> None:
    fake_redis = FakeStrictRedis(decode_responses=True)
    stored_hash = "0000000000000000"
    near_hash = "0000000000000007"  # distance = 3
    far_hash = "00000000000000ff"  # distance = 8

    fake_redis.sadd(deduplication_set_key(), stored_hash)

    # Default threshold=0 keeps exact-only behavior
    assert is_duplicate_hash(near_hash, redis_client=fake_redis) is False
    assert is_duplicate_hash(stored_hash, redis_client=fake_redis) is True

    # With threshold=5, near_hash is detected while far_hash is not
    assert is_duplicate_hash(near_hash, redis_client=fake_redis, threshold=5) is True
    assert is_duplicate_hash(far_hash, redis_client=fake_redis, threshold=5) is False


def test_check_and_add_hash_respects_threshold() -> None:
    fake_redis = FakeStrictRedis(decode_responses=True)
    base_hash = "0000000000000000"
    near_hash = "0000000000000003"  # distance = 2
    distinct_hash = "ffffffffffffffff"  # distance = 64

    assert check_and_add_hash(base_hash, redis_client=fake_redis, threshold=5) is True
    assert check_and_add_hash(near_hash, redis_client=fake_redis, threshold=5) is False
    assert fake_redis.scard(deduplication_set_key()) == 1

    assert (
        check_and_add_hash(distinct_hash, redis_client=fake_redis, threshold=5) is True
    )
    assert fake_redis.scard(deduplication_set_key()) == 2
