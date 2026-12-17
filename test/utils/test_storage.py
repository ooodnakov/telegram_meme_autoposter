from types import SimpleNamespace

import pytest
from miniopy_async.error import MinioException, S3Error
from pytest_mock import MockerFixture
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    DOWNLOADS_PATH,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    TRASH_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.db import _redis_key
from telegram_auto_poster.utils.storage import _object_cache_populated_key


@pytest.fixture
def mock_minio_client(mocker: MockerFixture):
    """Fixture to create a mock Minio client."""
    client = mocker.MagicMock()
    client.bucket_exists = mocker.AsyncMock(return_value=True)
    client.make_bucket = mocker.AsyncMock()
    client.fput_object = mocker.AsyncMock()
    client.fget_object = mocker.AsyncMock()
    client.stat_object = mocker.AsyncMock()
    client.remove_object = mocker.AsyncMock()
    client.copy_object = mocker.AsyncMock()
    client.list_objects = mocker.AsyncMock(return_value=[])
    client.get_object = mocker.AsyncMock()
    return client


class FakeRedis:
    def __init__(self):
        self.hash_store: dict[str, dict[str, str]] = {}
        self.zset_store: dict[str, list[str]] = {}
        self.kv_store: dict[str, str] = {}

    async def set(self, key, value):
        self.kv_store[key] = str(value)
        return True

    async def get(self, key):
        return self.kv_store.get(key)

    async def hset(self, key, field=None, value=None, mapping=None):
        if mapping is not None:
            self.hash_store.setdefault(key, {}).update(mapping)
        elif field is not None and value is not None:
            self.hash_store.setdefault(key, {})[field] = value
        else:
            raise ValueError("hset requires field and value or mapping")

    async def hgetall(self, key):
        return self.hash_store.get(key, {}).copy()

    async def hdel(self, key, *fields):
        if key not in self.hash_store:
            return
        for field in fields:
            self.hash_store[key].pop(field, None)

    async def zadd(self, key, mapping):
        items = self.zset_store.setdefault(key, [])
        for member in mapping.keys():
            if member not in items:
                items.append(member)
        items.sort()

    async def zrem(self, key, *members):
        if key in self.zset_store:
            self.zset_store[key] = [m for m in self.zset_store[key] if m not in members]

    async def zrangebylex(self, key, min_val, max_val, start=None, num=None):
        items = self.zset_store.get(key, [])

        def gte_min(item):
            if min_val == "-":
                return True
            prefix = min_val[1:].encode("utf-8")
            raw = item.encode("utf-8")
            return raw >= prefix if min_val.startswith("[") else raw > prefix

        def lte_max(item):
            if max_val == "+":
                return True
            prefix = max_val[1:].encode("utf-8")
            raw = item.encode("utf-8")
            return raw <= prefix if max_val.startswith("[") else raw < prefix

        filtered = sorted(
            (i for i in items if gte_min(i) and lte_max(i)),
            key=lambda s: s.encode("utf-8"),
        )
        if start is not None:
            filtered = filtered[start:]
        if num is not None:
            filtered = filtered[:num]
        return filtered

    async def zcard(self, key):
        return len(self.zset_store.get(key, []))

    async def zlexcount(self, key, min_val, max_val):
        items = await self.zrangebylex(key, min_val, max_val)
        return len(items)

    async def exists(self, key):
        return int(
            key in self.zset_store or key in self.hash_store or key in self.kv_store
        )

    async def delete(self, *keys):
        for key in keys:
            self.zset_store.pop(key, None)
            self.hash_store.pop(key, None)
            self.kv_store.pop(key, None)

    def pipeline(self):
        parent = self

        class Pipeline:
            def __init__(self):
                self.commands = []

            def delete(self, *keys):
                self.commands.append(("delete", keys))
                return self

            def zadd(self, key, mapping):
                self.commands.append(("zadd", key, mapping))
                return self

            def set(self, key, value):
                self.commands.append(("set", key, value))
                return self

            def hset(self, key, mapping):
                self.commands.append(("hset", key, mapping))
                return self

            def hdel(self, key, field):
                self.commands.append(("hdel", key, field))
                return self

            async def execute(self):
                for cmd in self.commands:
                    if cmd[0] == "delete":
                        await parent.delete(*cmd[1])
                    elif cmd[0] == "zadd":
                        await parent.zadd(cmd[1], cmd[2])
                    elif cmd[0] == "set":
                        await parent.set(cmd[1], cmd[2])
                    elif cmd[0] == "hset":
                        await parent.hset(cmd[1], mapping=cmd[2])
                    elif cmd[0] == "hdel":
                        await parent.hdel(cmd[1], cmd[2])
                self.commands.clear()

        return Pipeline()


@pytest.fixture
def mock_redis_client() -> FakeRedis:
    return FakeRedis()


@pytest.fixture(autouse=True)
def patch_redis_client(mocker: MockerFixture, mock_redis_client: FakeRedis):
    mocker.patch(
        "telegram_auto_poster.utils.storage.get_async_redis_client",
        return_value=mock_redis_client,
    )


@pytest.fixture
def storage_factory(mock_minio_client):
    """Factory to create a clean MinioStorage instance."""

    def _create():
        from telegram_auto_poster.utils.storage import MinioStorage as StorageClass

        StorageClass._instance = None
        StorageClass._initialized = False
        return StorageClass(client=mock_minio_client)

    return _create


@pytest.fixture
def storage(storage_factory):
    """Provides a MinioStorage instance for each test."""
    storage_instance = storage_factory()
    yield storage_instance
    from telegram_auto_poster.utils.storage import MinioStorage as StorageClass

    StorageClass._instance = None
    StorageClass._initialized = False


def test_init_storage(storage, mock_minio_client):
    """Test that the Minio client is initialized and buckets are checked."""
    mock_minio_client.bucket_exists.assert_called_once_with(BUCKET_MAIN)
    assert storage.client == mock_minio_client


def test_init_storage_bucket_creation(mock_minio_client, storage_factory):
    """Test that a bucket is created if it doesn't exist."""
    mock_minio_client.bucket_exists.return_value = False
    storage_factory()
    mock_minio_client.make_bucket.assert_called_once_with(BUCKET_MAIN)


@pytest.mark.asyncio
async def test_store_and_get_submission_metadata(storage):
    """Test storing and retrieving submission metadata."""
    await storage.store_submission_metadata(
        "obj1",
        123,
        456,
        "photo",
        message_id=789,
        media_hash="hash1",
        group_id="g1",
        source="src1",
    )
    meta = await storage.get_submission_metadata("obj1")
    assert meta["user_id"] == 123
    assert meta["chat_id"] == 456
    assert meta["group_id"] == "g1"
    assert meta["source"] == "src1"


@pytest.mark.asyncio
async def test_get_submission_metadata_normalizes_prefix(storage):
    """Return metadata when only the basename is provided."""
    object_name = f"{PHOTOS_PATH}/obj3"
    await storage.store_submission_metadata(object_name, 1, 2, "photo")
    meta = await storage.get_submission_metadata("obj3")
    assert meta is not None


@pytest.mark.asyncio
async def test_get_submission_metadata_from_redis(
    storage, mock_minio_client, mock_redis_client
):
    """Metadata is retrieved from Redis when not in memory."""
    await storage.store_submission_metadata(
        "obj_redis",
        111,
        222,
        "photo",
        message_id=333,
        media_hash="hash2",
        group_id="g2",
        source="src2",
    )
    # Clear in-memory cache to force Redis lookup
    storage.submission_metadata = {}
    meta = await storage.get_submission_metadata("obj_redis")
    assert meta["user_id"] == 111
    assert meta["chat_id"] == 222
    assert meta["group_id"] == "g2"
    mock_minio_client.stat_object.assert_not_called()


@pytest.mark.asyncio
async def test_submission_metadata_round_trip_includes_caption_and_source(storage):
    """Round-trip Redis serialization should preserve caption and source."""
    await storage.store_submission_metadata(
        "obj_full",
        321,
        654,
        "photo",
        message_id=987,
        media_hash="hash-full",
        group_id="group-full",
        caption="hello world",
        source="source-full",
    )

    storage.submission_metadata = {}
    meta = await storage.get_submission_metadata("obj_full")

    assert meta["user_id"] == 321
    assert meta["chat_id"] == 654
    assert meta["message_id"] == 987
    assert meta["caption"] == "hello world"
    assert meta["source"] == "source-full"
    assert meta["search_text"] == "obj_full hello world source-full"


@pytest.mark.asyncio
async def test_update_submission_metadata_preserves_caption_and_source(storage):
    """Updating unrelated fields must not remove caption/source."""
    await storage.store_submission_metadata(
        "obj_update",
        100,
        200,
        "photo",
        caption="keep me",
        source="keep source",
    )

    updated = await storage.update_submission_metadata(
        "obj_update", review_message_id=555
    )

    assert updated["review_message_id"] == 555
    assert updated["caption"] == "keep me"
    assert updated["source"] == "keep source"


@pytest.mark.asyncio
async def test_update_submission_metadata_resolves_prefixed_key(storage):
    """Updating basename metadata should reuse the stored prefixed key."""

    await storage.store_submission_metadata(
        f"{PHOTOS_PATH}/batch_obj.jpg",
        100,
        200,
        "photo",
        caption="keep me",
        source="keep source",
    )

    updated = await storage.update_submission_metadata(
        "batch_obj.jpg",
        ocr_text="hello",
        ocr_status="completed",
    )

    assert updated["ocr_text"] == "hello"
    assert updated["search_text"] == "batch_obj.jpg keep me keep source hello"
    assert f"{PHOTOS_PATH}/batch_obj.jpg" in storage.submission_metadata
    assert "batch_obj.jpg" not in storage.submission_metadata


@pytest.mark.asyncio
async def test_refresh_submission_search_text_rebuilds_cached_value(storage):
    """Refreshing search text should backfill the Redis cache from OCR metadata."""

    await storage.store_submission_metadata(
        "ocr_item.jpg",
        1,
        2,
        "photo",
        caption="hello",
        source="@source",
    )
    await storage.update_submission_metadata("ocr_item.jpg", ocr_text="top text")
    await storage.update_submission_metadata("ocr_item.jpg", search_text="")

    refreshed = await storage.refresh_submission_search_text("ocr_item.jpg")

    assert refreshed is not None
    assert refreshed["search_text"] == "ocr_item.jpg hello @source top text"


@pytest.mark.asyncio
async def test_get_submission_metadata_missing(storage, mock_minio_client):
    """Return ``None`` when metadata is absent in memory and Valkey."""
    storage.submission_metadata = {}
    meta = await storage.get_submission_metadata("obj2")
    assert meta is None
    mock_minio_client.stat_object.assert_not_called()


@pytest.mark.asyncio
async def test_mark_notified(storage, mock_redis_client):
    """Test marking a submission as notified."""
    await storage.store_submission_metadata("obj1", 123, 456, "photo")
    meta = await storage.get_submission_metadata("obj1")
    assert meta["notified"] is False
    await storage.mark_notified("obj1")
    meta = await storage.get_submission_metadata("obj1")
    assert meta["notified"] is True
    data = await mock_redis_client.hgetall(_redis_key("submissions", "obj1"))
    assert data["notified"] == "1"


@pytest.mark.asyncio
async def test_upload_file(storage, mock_minio_client, mock_redis_client, tmp_path):
    """Uploading updates object cache only when cache is already populated."""
    cache_key = _redis_key("objects", BUCKET_MAIN)
    mock_redis_client.kv_store[_object_cache_populated_key(BUCKET_MAIN)] = "1"
    file = tmp_path / "test.jpg"
    file.write_text("content")
    await storage.upload_file(
        str(file), user_id=123, chat_id=456, group_id="g3", source="src3"
    )
    mock_minio_client.fput_object.assert_awaited_once()
    kwargs = mock_minio_client.fput_object.await_args.kwargs
    assert kwargs["bucket_name"] == BUCKET_MAIN
    assert kwargs["object_name"].startswith(PHOTOS_PATH)
    assert "metadata" not in kwargs
    meta = storage.submission_metadata[kwargs["object_name"]]
    assert meta["user_id"] == 123
    assert meta["group_id"] == "g3"
    assert meta["source"] == "src3"
    assert kwargs["object_name"] in mock_redis_client.zset_store[cache_key]


@pytest.mark.asyncio
async def test_upload_file_does_not_poison_cold_cache(
    storage, mock_minio_client, mock_redis_client, tmp_path, mocker: MockerFixture
):
    """Uploading before a full bucket sync must not poison the Valkey object cache."""
    cache_key = _redis_key("objects", BUCKET_MAIN)
    file = tmp_path / "new.jpg"
    file.write_text("content")
    assert await storage.upload_file(str(file)) is True
    assert cache_key not in mock_redis_client.zset_store

    async def gen():
        for name in ["photos/existing.jpg", "photos/new.jpg"]:
            yield SimpleNamespace(object_name=name)

    mock_minio_client.list_objects = mocker.Mock(return_value=gen())
    files = await storage.list_files(BUCKET_MAIN)
    assert files == ["photos/existing.jpg", "photos/new.jpg"]


@pytest.mark.asyncio
async def test_upload_file_case_insensitive_extensions_and_source_only_metadata(
    storage, mock_minio_client, tmp_path
):
    """Uppercase/webp extensions and source-only metadata should be handled properly."""
    for filename, expected_prefix in (
        ("PIC.JPG", f"{PHOTOS_PATH}/"),
        ("sticker.WEBP", f"{PHOTOS_PATH}/"),
        ("CLIP.MP4", f"{VIDEOS_PATH}/"),
    ):
        f = tmp_path / filename
        f.write_bytes(b"data")
        assert await storage.upload_file(str(f), source="@src") is True
        obj_name = mock_minio_client.fput_object.await_args.kwargs["object_name"]
        assert obj_name.startswith(expected_prefix)
        meta = await storage.get_submission_metadata(obj_name)
        assert meta is not None
        assert meta["source"] == "@src"


@pytest.mark.asyncio
async def test_download_file(storage, mock_minio_client, tmp_path):
    """Test downloading a file."""
    file = tmp_path / "download.jpg"
    assert await storage.download_file("obj1", BUCKET_MAIN, file_path=str(file)) is True
    mock_minio_client.fget_object.assert_awaited_once_with(
        bucket_name=BUCKET_MAIN, object_name="obj1", file_path=str(file)
    )


@pytest.mark.asyncio
async def test_download_file_requires_file_path(storage):
    """Calling download_file without file_path should fail instead of leaking temp files."""
    with pytest.raises(ValueError, match="file_path"):
        await storage.download_file("obj1", BUCKET_MAIN, file_path=None)


@pytest.mark.asyncio
async def test_get_presigned_url_uses_cached_internal_base_url(
    storage, mock_minio_client, mocker: MockerFixture
):
    """Presigned URLs delegate public host rewriting to miniopy_async change_host."""
    mock_minio_client.presigned_get_object = mocker.AsyncMock(
        return_value="https://cdn.example.com/path/to/object"
    )
    mocker.patch(
        "telegram_auto_poster.utils.storage.get_config",
        return_value=SimpleNamespace(
            minio=SimpleNamespace(public_url="https://cdn.example.com")
        ),
    )

    url = await storage.get_presigned_url("path/to/object")

    assert url == "https://cdn.example.com/path/to/object"
    assert (
        mock_minio_client.presigned_get_object.await_args.kwargs["change_host"]
        == "https://cdn.example.com"
    )


@pytest.mark.asyncio
async def test_get_object_data(storage, mock_minio_client, mocker: MockerFixture):
    """Test getting object data."""
    mock_response = mocker.MagicMock()
    mock_response.read = mocker.AsyncMock(return_value=b"data")
    mock_response.close = mocker.AsyncMock()
    mock_response.release_conn = mocker.AsyncMock()
    mock_minio_client.get_object.return_value = mock_response
    try:
        data = await storage.get_object_data("obj1", BUCKET_MAIN)
        assert data == b"data"
        mock_response.close.assert_awaited_once()
        mock_response.release_conn.assert_awaited_once()
    finally:
        await storage.close()


@pytest.mark.asyncio
async def test_get_object_data_closes_response_on_read_error(
    storage, mock_minio_client, mocker: MockerFixture
):
    """HTTP response must still be closed and released if read() raises."""
    mock_response = mocker.MagicMock()
    mock_response.read = mocker.AsyncMock(side_effect=RuntimeError("read failed"))
    mock_response.close = mocker.AsyncMock()
    mock_response.release_conn = mocker.AsyncMock()
    mock_minio_client.get_object.return_value = mock_response

    try:
        with pytest.raises(RuntimeError, match="read failed"):
            await storage.get_object_data("obj1", BUCKET_MAIN)

        mock_response.close.assert_awaited_once()
        mock_response.release_conn.assert_awaited_once()
    finally:
        await storage.close()


@pytest.mark.asyncio
async def test_get_object_data_minio_error(storage, mock_minio_client):
    """Test MinioException is raised when getting object data fails."""
    mock_minio_client.get_object.side_effect = MinioException("Failed to get object")
    try:
        with pytest.raises(MinioException):
            await storage.get_object_data("obj1", BUCKET_MAIN)
    finally:
        await storage.close()


@pytest.mark.asyncio
async def test_delete_file(storage, mock_minio_client, mock_redis_client):
    """Permanent deletion removes object, evicts cache, and cleans submission metadata."""
    cache_key = _redis_key("objects", BUCKET_MAIN)
    mock_redis_client.zset_store[cache_key] = ["photos/obj1.jpg"]
    await storage.store_submission_metadata("photos/obj1.jpg", 1, 2, "photo")

    assert await storage.delete_file("photos/obj1.jpg", BUCKET_MAIN) is True

    mock_minio_client.remove_object.assert_awaited_once_with(
        bucket_name=BUCKET_MAIN, object_name="photos/obj1.jpg"
    )
    assert "photos/obj1.jpg" not in mock_redis_client.zset_store[cache_key]
    assert "photos/obj1.jpg" not in storage.submission_metadata
    assert (
        _redis_key("submissions", "photos/obj1.jpg") not in mock_redis_client.hash_store
    )


@pytest.mark.asyncio
async def test_copy_and_move_file_maintain_cache_and_metadata(
    storage, mock_minio_client, mock_redis_client
):
    """copy_file and move_file keep Valkey cache synchronized and preserve metadata."""
    cache_key = _redis_key("objects", BUCKET_MAIN)
    mock_redis_client.kv_store[_object_cache_populated_key(BUCKET_MAIN)] = "1"
    mock_redis_client.zset_store[cache_key] = [f"{PHOTOS_PATH}/a.jpg"]
    await storage.store_submission_metadata(f"{PHOTOS_PATH}/a.jpg", 10, 20, "photo")

    assert (
        await storage.copy_file(
            f"{PHOTOS_PATH}/a.jpg", f"{SCHEDULED_PATH}/a.jpg", BUCKET_MAIN
        )
        is True
    )
    assert f"{SCHEDULED_PATH}/a.jpg" in mock_redis_client.zset_store[cache_key]

    assert (
        await storage.move_file(
            f"{PHOTOS_PATH}/a.jpg", f"{TRASH_PATH}/{PHOTOS_PATH}/a.jpg", BUCKET_MAIN
        )
        is True
    )
    assert f"{PHOTOS_PATH}/a.jpg" not in mock_redis_client.zset_store[cache_key]
    assert (
        f"{TRASH_PATH}/{PHOTOS_PATH}/a.jpg" in mock_redis_client.zset_store[cache_key]
    )
    # Metadata must survive move_file and be resolvable via the new prefixed path
    meta = await storage.get_submission_metadata(f"{TRASH_PATH}/{PHOTOS_PATH}/a.jpg")
    assert meta is not None
    assert meta["user_id"] == 10


@pytest.mark.asyncio
async def test_copy_and_move_file_reject_identical_names(storage):
    with pytest.raises(ValueError):
        await storage.copy_file("photos/a.jpg", "photos/a.jpg")
    with pytest.raises(ValueError):
        await storage.move_file("photos/a.jpg", "photos/a.jpg")


@pytest.mark.asyncio
async def test_move_file_rolls_back_when_source_delete_fails(
    storage, mock_minio_client, mock_redis_client
):
    cache_key = _redis_key("objects", BUCKET_MAIN)
    mock_redis_client.kv_store[_object_cache_populated_key(BUCKET_MAIN)] = "1"
    mock_redis_client.zset_store[cache_key] = ["photos/a.jpg"]
    # First remove_object (source) fails; second (rollback dest) succeeds
    mock_minio_client.remove_object.side_effect = [
        MinioException("delete failed"),
        None,
    ]

    moved = await storage.move_file("photos/a.jpg", "scheduled/a.jpg", BUCKET_MAIN)

    assert moved is False
    assert "photos/a.jpg" in mock_redis_client.zset_store[cache_key]
    assert "scheduled/a.jpg" not in mock_redis_client.zset_store[cache_key]


@pytest.mark.asyncio
async def test_file_exists(storage, mock_minio_client):
    """Test checking if a file exists."""
    assert await storage.file_exists("obj1", BUCKET_MAIN) is True
    mock_minio_client.stat_object.assert_awaited_once_with(
        bucket_name=BUCKET_MAIN, object_name="obj1"
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["NoSuchKey", "NoSuchObject", "NoSuchBucket"])
async def test_file_exists_returns_false_only_on_not_found_s3_errors(
    storage, mock_minio_client, code
):
    err = S3Error(code, "not found", "/missing.jpg", "req-id", "host-id", response=None)
    mock_minio_client.stat_object.side_effect = err

    assert await storage.file_exists("missing.jpg", BUCKET_MAIN) is False


@pytest.mark.asyncio
async def test_file_exists_reraises_non_not_found_errors(storage, mock_minio_client):
    err = S3Error(
        "InternalError", "internal error", "/obj1", "req-id", "host-id", response=None
    )
    mock_minio_client.stat_object.side_effect = err
    with pytest.raises(S3Error):
        await storage.file_exists("obj1", BUCKET_MAIN)

    mock_minio_client.stat_object.side_effect = MinioException("timeout")
    with pytest.raises(MinioException):
        await storage.file_exists("obj1", BUCKET_MAIN)


@pytest.mark.asyncio
async def test_mark_notified_and_store_review_message_resolve_prefixed_key(
    storage, mock_redis_client
):
    """Basename calls should update the existing prefixed metadata key without shadow hashes."""
    prefixed = f"{PHOTOS_PATH}/meme.jpg"
    await storage.store_submission_metadata(
        prefixed, 111, 222, "photo", caption="funny", source="@chan"
    )

    assert await storage.mark_notified("meme.jpg") is True
    await storage.store_review_message("meme.jpg", 999, 888)

    assert _redis_key("submissions", "meme.jpg") not in mock_redis_client.hash_store
    meta = await storage.get_submission_metadata("meme.jpg")
    assert meta is not None
    assert meta["user_id"] == 111
    assert meta["notified"] is True
    assert meta["review_chat_id"] == 999
    assert meta["review_message_id"] == 888
    assert await storage.get_review_message("meme.jpg") == (999, 888)


@pytest.mark.asyncio
async def test_metadata_lookup_resolves_across_prefixes_and_sees_cross_process_updates(
    storage, mock_redis_client
):
    """Prefixed paths find metadata and always observe updates written directly in Valkey."""
    prefixed = f"{PHOTOS_PATH}/cross.jpg"
    await storage.store_submission_metadata(prefixed, 1, 2, "photo", caption="v1")

    # Simulate another process updating caption directly in Valkey
    await mock_redis_client.hset(
        _redis_key("submissions", prefixed), "caption", "v2-from-web"
    )

    for lookup in (
        f"{TRASH_PATH}/{PHOTOS_PATH}/cross.jpg",
        f"{SCHEDULED_PATH}/cross.jpg",
        f"{DOWNLOADS_PATH}/cross.jpg",
        "cross.jpg",
    ):
        meta = await storage.get_submission_metadata(lookup)
        assert meta is not None
        assert meta["caption"] == "v2-from-web"


@pytest.mark.asyncio
async def test_list_files_from_cache(storage, mock_minio_client, mock_redis_client):
    """Listing uses cached entries when populated, including UTF-8 Cyrillic & emoji names."""
    cache_key = _redis_key("objects", BUCKET_MAIN)
    mock_redis_client.kv_store[_object_cache_populated_key(BUCKET_MAIN)] = "1"
    mock_redis_client.zset_store[cache_key] = [
        "photos/a.jpg",
        "photos/мем.jpg",
        "photos/🔥.jpg",
        "videos/b.mp4",
    ]
    files = await storage.list_files(BUCKET_MAIN, prefix="photos/")
    assert files == ["photos/a.jpg", "photos/мем.jpg", "photos/🔥.jpg"]
    assert await storage.count_files(BUCKET_MAIN, prefix="photos/") == 3
    mock_minio_client.list_objects.assert_not_called()


@pytest.mark.asyncio
async def test_list_files_populates_cache(
    storage, mock_minio_client, mock_redis_client, mocker: MockerFixture
):
    """Listing populates cache and sentinel when missing."""
    cache_key = _redis_key("objects", BUCKET_MAIN)

    async def gen():
        for name in ["a.jpg", "b.jpg"]:
            yield SimpleNamespace(object_name=name)

    mock_minio_client.list_objects = mocker.Mock(return_value=gen())

    files = await storage.list_files(BUCKET_MAIN)
    assert files == ["a.jpg", "b.jpg"]
    mock_minio_client.list_objects.assert_called_once_with(
        BUCKET_MAIN, prefix=None, recursive=True
    )
    assert mock_redis_client.zset_store[cache_key] == ["a.jpg", "b.jpg"]
    assert _object_cache_populated_key(BUCKET_MAIN) in mock_redis_client.kv_store


@pytest.mark.asyncio
async def test_list_files_with_prefix_does_not_cache(
    storage, mock_minio_client, mock_redis_client, mocker: MockerFixture
):
    """Prefix listings should not populate the cache or affect other prefixes."""
    cache_key = _redis_key("objects", BUCKET_MAIN)

    async def gen_a():
        yield SimpleNamespace(object_name="a.jpg")

    async def gen_b():
        yield SimpleNamespace(object_name="b.jpg")

    def side_effect(bucket, prefix=None, recursive=True):
        return gen_a() if prefix == "a" else gen_b()

    mock_minio_client.list_objects = mocker.Mock(side_effect=side_effect)

    files_a = await storage.list_files(BUCKET_MAIN, prefix="a")
    assert files_a == ["a.jpg"]
    assert cache_key not in mock_redis_client.zset_store

    files_b = await storage.list_files(BUCKET_MAIN, prefix="b")
    assert files_b == ["b.jpg"]
    assert mock_minio_client.list_objects.call_count == 2
    assert cache_key not in mock_redis_client.zset_store


@pytest.mark.asyncio
async def test_count_files_uses_cache(storage, mock_minio_client, mock_redis_client):
    """Counting uses Valkey's sorted set when populated."""
    cache_key = _redis_key("objects", BUCKET_MAIN)
    mock_redis_client.kv_store[_object_cache_populated_key(BUCKET_MAIN)] = "1"
    mock_redis_client.zset_store[cache_key] = ["a.jpg", "b.jpg"]
    assert await storage.count_files(BUCKET_MAIN) == 2
    assert await storage.count_files(BUCKET_MAIN, prefix="a") == 1
    mock_minio_client.list_objects.assert_not_called()


@pytest.mark.asyncio
async def test_get_submission_metadata_bulk_pipelines_single_roundtrip(
    storage, mock_redis_client, mocker: MockerFixture
):
    """Bulk metadata lookup should issue one pipelined execute() per chunk."""
    mock_redis_client.hash_store[_redis_key("submissions", "a.jpg")] = {
        "user_id": "101",
        "caption": "Alpha",
    }
    mock_redis_client.hash_store[_redis_key("submissions", "b.jpg")] = {
        "source": "@memes",
        "include_attribution": "0",
    }
    storage.submission_metadata["stale.jpg"] = {"caption": "stale"}

    pipeline_executes = 0
    original_pipeline = mock_redis_client.pipeline

    def pipeline_with_hgetall(*, transaction: bool = True):
        base = original_pipeline()
        queued: list[tuple[str, str]] = []

        def hgetall(key: str):
            queued.append(("hgetall", key))
            return base

        async def execute():
            nonlocal pipeline_executes
            pipeline_executes += 1
            return [
                dict(mock_redis_client.hash_store.get(key, {})) for _, key in queued
            ]

        base.hgetall = hgetall
        base.execute = execute
        return base

    mock_redis_client.pipeline = pipeline_with_hgetall
    direct_hgetall = mocker.spy(mock_redis_client, "hgetall")

    results = await storage.get_submission_metadata_bulk(
        ["a.jpg", f"{PHOTOS_PATH}/b.jpg", "stale.jpg"]
    )
    assert pipeline_executes == 1
    assert direct_hgetall.call_count == 0
    assert results[0] is not None and results[0]["caption"] == "Alpha"
    assert results[1] is not None and results[1]["source"] == "@memes"
    assert results[1]["include_attribution"] is False
    assert results[2] is None
    assert "stale.jpg" not in storage.submission_metadata


@pytest.mark.asyncio
async def test_metadata_read_and_write_paths_pipeline_single_scan(
    storage, mock_redis_client, mocker: MockerFixture
):
    """Single-object metadata lookups and mutations should pipeline candidates in 1 scan."""
    prefixed = f"{PHOTOS_PATH}/piped.jpg"
    mock_redis_client.hash_store[_redis_key("submissions", prefixed)] = {
        "user_id": "42",
        "caption": "hello",
        "source": "@chan",
        "notified": "0",
    }

    read_pipeline_executes = 0
    write_pipeline_executes = 0
    original_pipeline = mock_redis_client.pipeline

    def full_pipeline(*, transaction: bool = True):
        base = original_pipeline()
        queued: list[tuple[str, tuple]] = []

        def hgetall(key: str):
            queued.append(("hgetall", (key,)))
            return base

        def exists(key: str):
            queued.append(("exists", (key,)))
            return base

        def hset(key: str, mapping):
            queued.append(("hset", (key, mapping)))
            return base

        def hdel(key: str, field: str):
            queued.append(("hdel", (key, field)))
            return base

        async def execute():
            nonlocal read_pipeline_executes, write_pipeline_executes
            is_read = bool(queued) and all(
                op in {"hgetall", "exists"} for op, _ in queued
            )
            if is_read:
                read_pipeline_executes += 1
            elif queued:
                write_pipeline_executes += 1
            results = []
            for op, args in queued:
                if op == "hgetall":
                    results.append(dict(mock_redis_client.hash_store.get(args[0], {})))
                elif op == "exists":
                    key = args[0]
                    results.append(
                        int(
                            key in mock_redis_client.zset_store
                            or key in mock_redis_client.hash_store
                            or key in mock_redis_client.kv_store
                        )
                    )
                elif op == "hset":
                    mock_redis_client.hash_store.setdefault(args[0], {}).update(args[1])
                    results.append(1)
                elif op == "hdel":
                    if args[0] in mock_redis_client.hash_store:
                        mock_redis_client.hash_store[args[0]].pop(args[1], None)
                    results.append(1)
            queued.clear()
            return results

        base.hgetall = hgetall
        base.exists = exists
        base.hset = hset
        base.hdel = hdel
        base.execute = execute
        return base

    mock_redis_client.pipeline = full_pipeline
    direct_exists = mocker.spy(mock_redis_client, "exists")
    direct_hgetall = mocker.spy(mock_redis_client, "hgetall")

    # 1. get_submission_metadata -> 1 pipelined read
    meta = await storage.get_submission_metadata("piped.jpg")
    assert meta is not None and meta["user_id"] == 42
    assert read_pipeline_executes == 1

    # 2. resolve_submission_metadata_key -> 1 pipelined read
    resolved = await storage.resolve_submission_metadata_key("piped.jpg")
    assert resolved == prefixed
    assert read_pipeline_executes == 2

    # 3. update_submission_metadata -> 1 pipelined read + 1 pipelined write (no double scan)
    updated = await storage.update_submission_metadata(
        "piped.jpg", ocr_text="meme text"
    )
    assert updated["ocr_text"] == "meme text"
    assert read_pipeline_executes == 3
    assert write_pipeline_executes == 1

    # 4. refresh_submission_search_text -> 1 pipelined read + 1 pipelined write
    refreshed = await storage.refresh_submission_search_text("piped.jpg")
    assert refreshed is not None and "meme text" in str(refreshed["search_text"])
    assert read_pipeline_executes == 4
    assert write_pipeline_executes == 2

    # 5. mark_notified -> 1 pipelined read
    assert await storage.mark_notified("piped.jpg") is True
    assert read_pipeline_executes == 5

    # 6. store_review_message -> 1 pipelined read
    await storage.store_review_message("piped.jpg", 123, 456)
    assert read_pipeline_executes == 6
    assert direct_exists.call_count == 0
    assert direct_hgetall.call_count == 0


@pytest.mark.asyncio
async def test_get_object_data_reuses_http_session_and_recreates_after_close(
    storage, mock_minio_client, mocker: MockerFixture
):
    """get_object_data should reuse one ClientSession per event loop and recreate when closed."""
    created_sessions: list[SimpleNamespace] = []

    def fake_session_factory():
        session = SimpleNamespace(closed=False)

        async def close():
            session.closed = True

        session.close = close
        created_sessions.append(session)
        return session

    mocker.patch(
        "telegram_auto_poster.utils.storage.aiohttp.ClientSession",
        side_effect=fake_session_factory,
    )

    def make_response(payload: bytes):
        resp = mocker.MagicMock()
        resp.read = mocker.AsyncMock(return_value=payload)
        resp.close = mocker.AsyncMock()
        resp.release_conn = mocker.AsyncMock()
        return resp

    mock_minio_client.get_object.side_effect = [
        make_response(b"first"),
        make_response(b"second"),
        make_response(b"third"),
        make_response(b"fourth"),
    ]

    assert await storage.get_object_data("a.jpg", BUCKET_MAIN) == b"first"
    assert await storage.get_object_data("b.jpg", BUCKET_MAIN) == b"second"
    assert len(created_sessions) == 1
    first_session = created_sessions[0]
    assert (
        mock_minio_client.get_object.await_args_list[0].kwargs["session"]
        is first_session
    )
    assert (
        mock_minio_client.get_object.await_args_list[1].kwargs["session"]
        is first_session
    )

    await storage.close()
    assert first_session.closed is True

    assert await storage.get_object_data("c.jpg", BUCKET_MAIN) == b"third"
    assert len(created_sessions) == 2
    second_session = created_sessions[1]
    assert second_session is not first_session
    assert (
        mock_minio_client.get_object.await_args_list[2].kwargs["session"]
        is second_session
    )

    # Simulate event loop change -> recreates session
    storage._http_session_loop = object()
    assert await storage.get_object_data("d.jpg", BUCKET_MAIN) == b"fourth"
    assert len(created_sessions) == 3
    third_session = created_sessions[2]
    assert third_session is not second_session
    assert (
        mock_minio_client.get_object.await_args_list[3].kwargs["session"]
        is third_session
    )

    await storage.close()
    assert third_session.closed is True
