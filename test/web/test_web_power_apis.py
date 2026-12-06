from __future__ import annotations

import asyncio
import datetime
import importlib
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from telegram_auto_poster.config import (
    BUCKET_MAIN,
    CONFIG,
    PHOTOS_PATH,
    SCHEDULED_PATH,
    SUGGESTION_CAPTION,
    TRASH_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.caption import OCRResult
from telegram_auto_poster.utils.general import prepare_group_items
from telegram_auto_poster.utils.storage import MinioStorage
from telegram_auto_poster.utils.timezone import UTC
from telegram_auto_poster.web.app import app

web_app_module = importlib.import_module("telegram_auto_poster.web.app")


def test_api_actions_returns_result_paths_for_all_actions(
    mocker, auth_client: TestClient, tmp_path
):
    tmp_img = tmp_path / "processed_1.jpg"
    tmp_img.write_bytes(b"imgdata")

    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(return_value=[]),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._try_edit_review_caption",
        new=mocker.AsyncMock(),
    )

    # 1. action == "ok" -> photos/batch_...
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(
            return_value={"user_id": 42, "include_attribution": False}
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_review_message",
        new=mocker.AsyncMock(return_value=None),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(tmp_img), "image/jpeg")),
    )
    mocker.patch("telegram_auto_poster.web.app.cleanup_temp_file")
    mocker.patch(
        "telegram_auto_poster.web.app.storage.upload_file",
        new=mocker.AsyncMock(return_value=True),
    )
    store_meta = mocker.patch(
        "telegram_auto_poster.web.app.storage.store_submission_metadata",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.delete_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.increment_batch_count",
        new=mocker.AsyncMock(return_value=1),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.stats.record_added_to_batch",
        new=mocker.AsyncMock(),
    )

    resp_ok = auth_client.post(
        "/api/actions",
        json={
            "action": "ok",
            "origin": "posts",
            "path": f"{PHOTOS_PATH}/processed_1.jpg",
        },
    )
    assert resp_ok.status_code == 200
    assert resp_ok.json() == {
        "status": "ok",
        "result_paths": [f"{PHOTOS_PATH}/batch_processed_1.jpg"],
    }
    assert store_meta.await_args.kwargs["include_attribution"] is False

    # 2. action == "schedule" -> scheduled/...
    mocker.patch(
        "telegram_auto_poster.web.app.get_scheduled_posts",
        return_value=[],
    )
    mocker.patch(
        "telegram_auto_poster.web.app.find_next_available_slot",
        return_value=datetime.datetime(2026, 12, 7, 12, 0, tzinfo=UTC),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch("telegram_auto_poster.web.app.add_scheduled_post")
    mocker.patch(
        "telegram_auto_poster.web.app.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )

    resp_sched = auth_client.post(
        "/api/actions",
        json={
            "action": "schedule",
            "origin": "posts",
            "paths": [f"{PHOTOS_PATH}/a.jpg", f"{VIDEOS_PATH}/b.mp4"],
        },
    )
    assert resp_sched.status_code == 200
    assert resp_sched.json() == {
        "status": "ok",
        "result_paths": [
            f"{SCHEDULED_PATH}/a.jpg",
            f"{SCHEDULED_PATH}/b.mp4",
        ],
    }

    # 3. action == "notok" -> trash/photos/...
    now = datetime.datetime(2026, 12, 6, 12, 0, tzinfo=UTC)
    mocker.patch(
        "telegram_auto_poster.web.app.move_to_trash",
        new=mocker.AsyncMock(
            return_value=(f"{TRASH_PATH}/{PHOTOS_PATH}/a.jpg", now, now)
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.stats.record_rejected",
        new=mocker.AsyncMock(),
    )

    resp_notok = auth_client.post(
        "/api/actions",
        json={
            "action": "notok",
            "origin": "posts",
            "path": f"{PHOTOS_PATH}/a.jpg",
        },
    )
    assert resp_notok.status_code == 200
    assert resp_notok.json() == {
        "status": "ok",
        "result_paths": [f"{TRASH_PATH}/{PHOTOS_PATH}/a.jpg"],
    }

    # 4. action == "push" -> []
    mocker.patch(
        "telegram_auto_poster.web.app._push_post",
        new=mocker.AsyncMock(),
    )
    resp_push = auth_client.post(
        "/api/actions",
        json={
            "action": "push",
            "origin": "posts",
            "path": f"{PHOTOS_PATH}/a.jpg",
        },
    )
    assert resp_push.status_code == 200
    assert resp_push.json() == {"status": "ok", "result_paths": []}


def test_batch_undo_migrates_metadata_decrements_counter_and_validates(
    mocker, auth_client: TestClient
):
    # Invalid / non-batch / traversal paths rejected with 400
    for bad_payload in (
        {"paths": []},
        {"path": f"{PHOTOS_PATH}/processed_1.jpg"},
        {"path": f"{PHOTOS_PATH}/batch_"},
        {"path": f"{PHOTOS_PATH}/batch_../escape.jpg"},
        {"path": f"{SCHEDULED_PATH}/batch_1.jpg"},
    ):
        resp = auth_client.post("/api/batch/undo", json=bad_payload)
        assert resp.status_code == 400

    # CSRF check
    assert (
        auth_client.post(
            "/api/batch/undo",
            json={"path": f"{PHOTOS_PATH}/batch_item.jpg"},
            headers={"Sec-Fetch-Site": "cross-site"},
        ).status_code
        == 403
    )

    # Missing file returns 404 and still invalidates cache
    inv = mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    resp_404 = auth_client.post(
        "/api/batch/undo",
        json={"path": f"{PHOTOS_PATH}/batch_missing.jpg"},
    )
    assert resp_404.status_code == 404
    inv.assert_awaited_once()

    # Happy path: photo + video batch items with full metadata
    inv.reset_mock()
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    full_meta = {
        "user_id": 77,
        "chat_id": 88,
        "media_type": "photo",
        "message_id": 99,
        "hash": "abc123",
        "group_id": "grp-1",
        "caption": "my caption",
        "source": "@channel",
        "ocr_text": "meme ocr",
        "ocr_status": "completed",
        "ocr_error": None,
        "ocr_checked_at": "2026-12-06T10:00:00+00:00",
        "ocr_duration_seconds": 0.42,
        "ocr_languages": "eng+rus",
        "timestamp": "2026-12-06T09:00:00+00:00",
        "notified": True,
        "include_attribution": False,
    }
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=full_meta),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_review_message",
        new=mocker.AsyncMock(return_value=(111, 222)),
    )
    move_mock = mocker.patch(
        "telegram_auto_poster.web.app.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )
    store_meta = mocker.patch(
        "telegram_auto_poster.web.app.storage.store_submission_metadata",
        new=mocker.AsyncMock(),
    )
    update_meta = mocker.patch(
        "telegram_auto_poster.web.app.storage.update_submission_metadata",
        new=mocker.AsyncMock(),
    )
    store_review = mocker.patch(
        "telegram_auto_poster.web.app.storage.store_review_message",
        new=mocker.AsyncMock(),
    )
    delete_meta = mocker.patch(
        "telegram_auto_poster.web.app.storage.delete_submission_metadata",
        new=mocker.AsyncMock(),
    )
    decr = mocker.patch(
        "telegram_auto_poster.web.app.decrement_batch_count",
        new=mocker.AsyncMock(),
    )
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )

    resp = auth_client.post(
        "/api/batch/undo",
        json={
            "paths": [
                f"{PHOTOS_PATH}/batch_processed_1.jpg",
                f"{VIDEOS_PATH}/batch_processed_2.mp4",
            ]
        },
    )
    assert resp.status_code == 200
    assert resp.json() == {
        "status": "ok",
        "restored_paths": [
            f"{PHOTOS_PATH}/processed_1.jpg",
            f"{VIDEOS_PATH}/processed_2.mp4",
        ],
    }

    assert move_mock.await_count == 2
    move_mock.assert_any_await(
        f"{PHOTOS_PATH}/batch_processed_1.jpg",
        f"{PHOTOS_PATH}/processed_1.jpg",
        BUCKET_MAIN,
    )
    move_mock.assert_any_await(
        f"{VIDEOS_PATH}/batch_processed_2.mp4",
        f"{VIDEOS_PATH}/processed_2.mp4",
        BUCKET_MAIN,
    )
    assert store_meta.await_count == 2
    first_kwargs = store_meta.await_args_list[0].kwargs
    assert first_kwargs["user_id"] == 77
    assert first_kwargs["caption"] == "my caption"
    assert first_kwargs["ocr_text"] == "meme ocr"
    assert first_kwargs["ocr_duration_seconds"] == 0.42
    assert first_kwargs["include_attribution"] is False
    assert update_meta.await_args_list[0].kwargs == {
        "timestamp": "2026-12-06T09:00:00+00:00",
        "notified": True,
    }
    store_review.assert_any_await(f"{PHOTOS_PATH}/processed_1.jpg", 111, 222)
    delete_meta.assert_any_await(f"{PHOTOS_PATH}/batch_processed_1.jpg")
    delete_meta.assert_any_await(f"{VIDEOS_PATH}/batch_processed_2.mp4")
    assert decr.await_count == 2
    inv.assert_awaited_once()
    record_event.assert_awaited_once()
    assert record_event.await_args.args[0] == "undo_batch"


def test_bulk_actions_partial_failure_total_failure_and_validation(
    mocker, auth_client: TestClient
):
    # Validation checks
    assert (
        auth_client.post(
            "/api/actions/bulk",
            json={
                "action": "remove_batch",
                "origin": "posts",
                "groups": [["photos/a.jpg"]],
            },
        ).status_code
        == 400
    )
    assert (
        auth_client.post(
            "/api/actions/bulk",
            json={"action": "ok", "origin": "evil", "groups": [["photos/a.jpg"]]},
        ).status_code
        == 400
    )
    assert (
        auth_client.post(
            "/api/actions/bulk",
            json={"action": "ok", "origin": "posts", "groups": []},
        ).status_code
        == 400
    )
    assert (
        auth_client.post(
            "/api/actions/bulk",
            json={
                "action": "ok",
                "origin": "posts",
                "groups": [[f"{PHOTOS_PATH}/p{i}.jpg"] for i in range(101)],
            },
        ).status_code
        == 400
    )

    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(return_value=[]),
    )
    inv = mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )

    # Partial failure: group 1 succeeds, group 2 raises, group 3 succeeds
    async def fake_execute(action: str, paths: list[str]) -> list[str]:
        if paths == [f"{PHOTOS_PATH}/bad.jpg"]:
            raise RuntimeError("boom")
        return [f"{PHOTOS_PATH}/batch_{p.split('/')[-1]}" for p in paths]

    mocker.patch(
        "telegram_auto_poster.web.app._execute_action_for_paths",
        side_effect=fake_execute,
    )

    resp = auth_client.post(
        "/api/actions/bulk",
        json={
            "action": "ok",
            "origin": "posts",
            "groups": [
                [f"{PHOTOS_PATH}/a.jpg"],
                [f"{PHOTOS_PATH}/bad.jpg"],
                [f"{PHOTOS_PATH}/b.jpg", f"{PHOTOS_PATH}/c.jpg"],
            ],
        },
    )
    assert resp.status_code == 200
    assert resp.json() == {
        "status": "ok",
        "processed": 2,
        "failed": 1,
        "result_groups": [
            [f"{PHOTOS_PATH}/batch_a.jpg"],
            [f"{PHOTOS_PATH}/batch_b.jpg", f"{PHOTOS_PATH}/batch_c.jpg"],
        ],
    }
    # Cache invalidated once in finally
    inv.assert_awaited_once()
    record_event.assert_not_awaited()  # empty metas returned by stub

    # Total failure -> HTTP 502
    inv.reset_mock()
    mocker.patch(
        "telegram_auto_poster.web.app._execute_action_for_paths",
        side_effect=RuntimeError("all failed"),
    )
    resp_502 = auth_client.post(
        "/api/actions/bulk",
        json={
            "action": "notok",
            "origin": "posts",
            "groups": [[f"{PHOTOS_PATH}/a.jpg"]],
        },
    )
    assert resp_502.status_code == 502
    inv.assert_awaited_once()


def test_media_caption_edit_validation_and_attribution_exposure(
    mocker, auth_client: TestClient
):
    # Path traversal & invalid paths rejected
    for bad_path in ("../secret.jpg", "/photos/a.jpg", "downloads/a.jpg", "photos/"):
        assert (
            auth_client.post(
                "/api/media/caption",
                json={"path": bad_path, "caption": "hi"},
            ).status_code
            == 400
        )

    # Caption > 1024 rejected
    assert (
        auth_client.post(
            "/api/media/caption",
            json={"path": f"{PHOTOS_PATH}/a.jpg", "caption": "x" * 1025},
        ).status_code
        == 400
    )

    # Update caption + include_attribution
    update_meta = mocker.patch(
        "telegram_auto_poster.web.app.storage.update_submission_metadata",
        new=mocker.AsyncMock(
            return_value={
                "user_id": 123,
                "caption": "Edited caption",
                "include_attribution": False,
                "search_text": "a.jpg edited caption",
            }
        ),
    )
    inv = mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )

    resp = auth_client.post(
        "/api/media/caption",
        json={
            "paths": [f"{PHOTOS_PATH}/a.jpg", f"{PHOTOS_PATH}/b.jpg"],
            "caption": "  Edited caption  ",
            "include_attribution": False,
        },
    )
    assert resp.status_code == 200
    assert resp.json() == {
        "status": "ok",
        "caption": "Edited caption",
        "include_attribution": False,
    }
    assert update_meta.await_count == 2
    update_meta.assert_any_await(
        f"{PHOTOS_PATH}/a.jpg",
        caption="Edited caption",
        include_attribution=False,
    )
    update_meta.assert_any_await(
        f"{PHOTOS_PATH}/b.jpg",
        caption="Edited caption",
        include_attribution=False,
    )
    inv.assert_awaited_once()
    record_event.assert_awaited_once()
    assert record_event.await_args.args[0] == "edit_caption"

    # Toggle include_attribution alone preserves existing caption
    update_meta.reset_mock()
    update_meta.return_value = {
        "user_id": 123,
        "caption": "Existing caption",
        "include_attribution": True,
    }
    resp_toggle = auth_client.post(
        "/api/media/caption",
        json={"path": f"{PHOTOS_PATH}/a.jpg", "include_attribution": True},
    )
    assert resp_toggle.status_code == 200
    assert resp_toggle.json() == {
        "status": "ok",
        "caption": "Existing caption",
        "include_attribution": True,
    }
    update_meta.assert_awaited_once_with(
        f"{PHOTOS_PATH}/a.jpg", include_attribution=True
    )

    # Clear caption via empty string
    update_meta.reset_mock()
    update_meta.return_value = {"user_id": 123, "include_attribution": True}
    resp_clear = auth_client.post(
        "/api/media/caption",
        json={"path": f"{PHOTOS_PATH}/a.jpg", "caption": "   "},
    )
    assert resp_clear.status_code == 200
    assert resp_clear.json() == {
        "status": "ok",
        "caption": None,
        "include_attribution": True,
    }
    update_meta.assert_awaited_once_with(f"{PHOTOS_PATH}/a.jpg", caption=None)


def test_suggestions_and_posts_expose_include_attribution_defaults(
    mocker, auth_client: TestClient
):
    mocker.patch(
        "telegram_auto_poster.web.app._get_cached_posts_summary_groups",
        new=mocker.AsyncMock(return_value=None),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._store_cached_posts_summary_groups",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._list_media",
        new=mocker.AsyncMock(
            return_value=[
                f"{PHOTOS_PATH}/processed_s1.jpg",
                f"{PHOTOS_PATH}/processed_s2.jpg",
                f"{PHOTOS_PATH}/processed_p1.jpg",
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(
            return_value=[
                (f"{PHOTOS_PATH}/processed_s1.jpg", {"user_id": 10}),
                (
                    f"{PHOTOS_PATH}/processed_s2.jpg",
                    {"user_id": 11, "include_attribution": False},
                ),
                (f"{PHOTOS_PATH}/processed_p1.jpg", {"source": "@memes"}),
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_presigned_url",
        new=mocker.AsyncMock(return_value="http://example.com/media.jpg"),
    )

    sugg = auth_client.get("/api/suggestions").json()
    by_path = {g["items"][0]["path"]: g for g in sugg["items"]}
    assert by_path[f"{PHOTOS_PATH}/processed_s1.jpg"]["include_attribution"] is True
    assert (
        by_path[f"{PHOTOS_PATH}/processed_s1.jpg"]["items"][0]["include_attribution"]
        is True
    )
    assert by_path[f"{PHOTOS_PATH}/processed_s2.jpg"]["include_attribution"] is False
    assert (
        by_path[f"{PHOTOS_PATH}/processed_s2.jpg"]["items"][0]["include_attribution"]
        is False
    )

    posts = auth_client.get("/api/posts").json()
    assert posts["items"][0]["include_attribution"] is None
    assert posts["items"][0]["items"][0]["include_attribution"] is None


@pytest.mark.asyncio
async def test_push_post_and_group_respect_include_attribution_false(mocker, tmp_path):
    img = tmp_path / "meme.jpg"
    img.write_bytes(b"jpegbytes")

    mocker.patch("telegram_auto_poster.web.app.get_scheduled_time", return_value=None)
    mocker.patch(
        "telegram_auto_poster.web.app.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(img), "image/jpeg")),
    )
    mocker.patch("telegram_auto_poster.web.app.cleanup_temp_file")
    send_media = mocker.patch(
        "telegram_auto_poster.web.app.send_media_to_telegram",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.stats.record_post_published",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._finalize_post",
        new=mocker.AsyncMock(),
    )

    # Single push with include_attribution=False omits SUGGESTION_CAPTION
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(
            return_value={"user_id": 55, "include_attribution": False}
        ),
    )
    await web_app_module._push_post(f"{PHOTOS_PATH}/meme.jpg")
    assert send_media.await_args.kwargs["caption"] is None

    # Single push with default (omitted) include_attribution includes SUGGESTION_CAPTION
    send_media.reset_mock()
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"user_id": 55}),
    )
    await web_app_module._push_post(f"{PHOTOS_PATH}/meme.jpg")
    assert send_media.await_args.kwargs["caption"] == (
        CONFIG.branding.suggestion_caption or SUGGESTION_CAPTION
    )

    # prepare_group_items + _push_post_group respect include_attribution=False
    mocker.patch(
        "telegram_auto_poster.utils.general.storage.get_submission_metadata",
        new=mocker.AsyncMock(
            return_value={"user_id": 55, "include_attribution": False}
        ),
    )
    mocker.patch(
        "telegram_auto_poster.utils.general.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(img), "image/jpeg")),
    )
    items, group_caption = await prepare_group_items([f"{PHOTOS_PATH}/meme.jpg"])
    try:
        assert len(items) == 1
        assert group_caption == ""
    finally:
        for item in items:
            item["file_obj"].close()

    # Even if prepare_group_items returns a caption, _push_post_group strips it if meta has include_attribution=False
    dummy_file = open(img, "rb")
    mocker.patch(
        "telegram_auto_poster.web.app.prepare_group_items",
        new=mocker.AsyncMock(
            return_value=(
                [
                    {
                        "path": f"{PHOTOS_PATH}/meme.jpg",
                        "file_name": "meme.jpg",
                        "media_type": "photo",
                        "temp_path": str(img),
                        "file_obj": dummy_file,
                        "meta": {"user_id": 55, "include_attribution": False},
                    }
                ],
                SUGGESTION_CAPTION,
            )
        ),
    )
    send_group = mocker.patch(
        "telegram_auto_poster.web.app.send_group_media",
        new=mocker.AsyncMock(),
    )
    await web_app_module._push_post_group([f"{PHOTOS_PATH}/meme.jpg"])
    assert send_group.await_args.args[3] == ""


@pytest.mark.asyncio
async def test_storage_include_attribution_valkey_serialization(mocker):
    from fakeredis import FakeAsyncRedis

    fake_redis = FakeAsyncRedis(decode_responses=True)
    mocker.patch(
        "telegram_auto_poster.utils.storage.get_async_redis_client",
        return_value=fake_redis,
    )
    mock_client = SimpleNamespace(bucket_exists=mocker.AsyncMock(return_value=True))
    prev_instance = MinioStorage._instance
    MinioStorage._instance = None
    store = MinioStorage(client=mock_client)
    try:
        await store.store_submission_metadata(
            f"{PHOTOS_PATH}/attr.jpg",
            user_id=12,
            media_type="photo",
            caption="old",
            include_attribution=False,
        )
        raw_hash = await fake_redis.hgetall(
            f"{CONFIG.valkey.prefix}:submissions:{PHOTOS_PATH}/attr.jpg"
        )
        assert raw_hash["include_attribution"] == "0"

        store.submission_metadata.clear()
        loaded = await store.get_submission_metadata(f"{PHOTOS_PATH}/attr.jpg")
        assert loaded is not None
        assert loaded["include_attribution"] is False

        updated = await store.update_submission_metadata(
            f"{PHOTOS_PATH}/attr.jpg",
            caption="new text",
            include_attribution=True,
        )
        assert updated["include_attribution"] is True
        assert "new text" in str(updated["search_text"])
        raw_hash_after = await fake_redis.hgetall(
            f"{CONFIG.valkey.prefix}:submissions:{PHOTOS_PATH}/attr.jpg"
        )
        assert raw_hash_after["include_attribution"] == "1"
    finally:
        MinioStorage._instance = prev_instance


def test_generate_caption_api_flows_and_cleanup(
    mocker, auth_client: TestClient, monkeypatch, tmp_path
):
    # Invalid path -> 400
    assert (
        auth_client.post(
            "/api/media/generate-caption",
            json={"path": "../etc/passwd"},
        ).status_code
        == 400
    )

    # Missing Gemini API key -> 503
    monkeypatch.setattr(CONFIG.gemini, "api_key", None)
    resp_503 = auth_client.post(
        "/api/media/generate-caption",
        json={"path": f"{PHOTOS_PATH}/meme.jpg"},
    )
    assert resp_503.status_code == 503

    # Configure Gemini key
    monkeypatch.setattr(CONFIG.gemini, "api_key", SecretStr("fake-gemini-key"))

    # 1. Reuses cached meta["ocr_text"] without downloading
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"ocr_text": "cached meme text"}),
    )
    download_mock = mocker.patch(
        "telegram_auto_poster.web.app.download_from_minio",
        new=mocker.AsyncMock(),
    )
    gen_mock = mocker.patch(
        "telegram_auto_poster.web.app.generate_caption_from_text",
        return_value="Generated caption!",
    )
    resp_cached = auth_client.post(
        "/api/media/generate-caption",
        json={"path": f"{PHOTOS_PATH}/meme.jpg"},
    )
    assert resp_cached.status_code == 200
    assert resp_cached.json() == {"status": "ok", "caption": "Generated caption!"}
    download_mock.assert_not_awaited()
    gen_mock.assert_called_once_with("cached meme text", CONFIG.caption.target_lang)

    # 2. Downloads & runs OCR + cleans up temp file when ocr_text absent
    tmp_img = tmp_path / "dl.jpg"
    tmp_img.write_bytes(b"imgdata")
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={}),
    )
    download_mock = mocker.patch(
        "telegram_auto_poster.web.app.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(tmp_img), "image/jpeg")),
    )
    cleanup_mock = mocker.patch("telegram_auto_poster.web.app.cleanup_temp_file")
    ocr_mock = mocker.patch(
        "telegram_auto_poster.web.app.extract_ocr_text",
        return_value=OCRResult(text="fresh ocr", status="completed"),
    )
    gen_mock = mocker.patch(
        "telegram_auto_poster.web.app.generate_caption_from_text",
        return_value="Fresh caption",
    )

    resp_fresh = auth_client.post(
        "/api/media/generate-caption",
        json={"path": f"{PHOTOS_PATH}/meme.jpg"},
    )
    assert resp_fresh.status_code == 200
    assert resp_fresh.json() == {"status": "ok", "caption": "Fresh caption"}
    download_mock.assert_awaited_once_with(f"{PHOTOS_PATH}/meme.jpg", BUCKET_MAIN)
    ocr_mock.assert_called_once_with(str(tmp_img))
    cleanup_mock.assert_called_once_with(str(tmp_img))
    gen_mock.assert_called_once_with("fresh ocr", CONFIG.caption.target_lang)

    # 3. Empty OCR text -> 422 and temp file still cleaned up
    cleanup_mock.reset_mock()
    mocker.patch(
        "telegram_auto_poster.web.app.extract_ocr_text",
        return_value=OCRResult(text="", status="completed"),
    )
    resp_empty = auth_client.post(
        "/api/media/generate-caption",
        json={"path": f"{PHOTOS_PATH}/meme.jpg"},
    )
    assert resp_empty.status_code == 422
    cleanup_mock.assert_called_once_with(str(tmp_img))


def test_sse_stream_requires_auth_and_emits_initial_snapshot(
    mocker, auth_client: TestClient
):
    # Unauthenticated request returns 401
    with TestClient(app) as anon_client:
        unauth = anon_client.get("/api/stream", params={"once": "1"})
        assert unauth.status_code == 401

    mocker.patch(
        "telegram_auto_poster.web.app._collect_all_post_summary_groups",
        new=mocker.AsyncMock(
            return_value=[
                {"submitter": {"is_suggestion": True}},
                {"submitter": {"is_suggestion": False}},
                {"submitter": None},
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_batch_count",
        new=mocker.AsyncMock(return_value=3),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_trashed_posts_count",
        new=mocker.AsyncMock(return_value=4),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_scheduled_posts_count",
        return_value=5,
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_event_history",
        new=mocker.AsyncMock(return_value=[{"timestamp": "2026-12-06T12:34:56+00:00"}]),
    )

    resp = auth_client.get("/api/stream", params={"once": "1"})
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    assert resp.headers["cache-control"] == "no-cache"
    assert resp.headers["connection"] == "keep-alive"
    assert resp.headers["x-accel-buffering"] == "no"

    lines = [line for line in resp.text.splitlines() if line]
    assert lines[0] == "event: snapshot"
    assert lines[1].startswith("data: ")
    payload = json.loads(lines[1].removeprefix("data: "))
    assert payload == {
        "suggestions_count": 1,
        "posts_count": 2,
        "batch_count": 3,
        "scheduled_count": 5,
        "trash_count": 4,
        "latest_event_ts": "2026-12-06T12:34:56+00:00",
    }


@pytest.mark.asyncio
async def test_sse_stream_generator_change_detection_heartbeat_and_shutdown(mocker):
    snapshots = [
        {
            "suggestions_count": 1,
            "posts_count": 2,
            "batch_count": 0,
            "scheduled_count": 0,
            "trash_count": 0,
            "latest_event_ts": None,
        },
        # Unchanged snapshot -> triggers heartbeat, NOT duplicate snapshot
        {
            "suggestions_count": 1,
            "posts_count": 2,
            "batch_count": 0,
            "scheduled_count": 0,
            "trash_count": 0,
            "latest_event_ts": None,
        },
        # Changed snapshot -> emits new snapshot
        {
            "suggestions_count": 1,
            "posts_count": 3,
            "batch_count": 0,
            "scheduled_count": 0,
            "trash_count": 0,
            "latest_event_ts": "2026-12-06T13:00:00+00:00",
        },
    ]
    call_idx = 0

    async def fake_snapshot() -> dict[str, object]:
        nonlocal call_idx
        result = snapshots[min(call_idx, len(snapshots) - 1)]
        call_idx += 1
        return result

    mocker.patch(
        "telegram_auto_poster.web.app._get_stream_snapshot",
        side_effect=fake_snapshot,
    )

    shutdown_event = asyncio.Event()
    fake_request = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(shutdown_event=shutdown_event)),
        is_disconnected=mocker.AsyncMock(return_value=False),
    )

    emitted: list[str] = []
    async for chunk in web_app_module._event_stream_generator(
        fake_request,
        poll_interval=0.01,
        heartbeat_interval=0.01,
    ):
        emitted.append(chunk)
        if len(emitted) == 3:
            shutdown_event.set()

    assert emitted[0].startswith("event: snapshot\ndata: ")
    assert emitted[1] == ": ping\n\n"
    assert emitted[2].startswith("event: snapshot\ndata: ")
    assert '"posts_count":3' in emitted[2]


@pytest.mark.asyncio
async def test_sse_stream_generator_exits_on_client_disconnect(mocker):
    mocker.patch(
        "telegram_auto_poster.web.app._get_stream_snapshot",
        new=mocker.AsyncMock(
            return_value={
                "suggestions_count": 0,
                "posts_count": 0,
                "batch_count": 0,
                "scheduled_count": 0,
                "trash_count": 0,
                "latest_event_ts": None,
            }
        ),
    )
    fake_request = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(shutdown_event=asyncio.Event())),
        is_disconnected=mocker.AsyncMock(return_value=True),
    )

    emitted = [
        chunk
        async for chunk in web_app_module._event_stream_generator(
            fake_request,
            poll_interval=0.01,
            heartbeat_interval=0.05,
        )
    ]
    assert len(emitted) == 1
    assert emitted[0].startswith("event: snapshot\ndata: ")


@pytest.mark.parametrize(
    ("endpoint", "payload"),
    [
        ("/api/batch/undo", {"path": f"{PHOTOS_PATH}/batch_a.jpg"}),
        (
            "/api/actions/bulk",
            {"action": "ok", "origin": "posts", "groups": [[f"{PHOTOS_PATH}/a.jpg"]]},
        ),
        ("/api/media/caption", {"path": f"{PHOTOS_PATH}/a.jpg", "caption": "hi"}),
        ("/api/media/generate-caption", {"path": f"{PHOTOS_PATH}/a.jpg"}),
    ],
)
def test_new_post_endpoints_enforce_auth_and_csrf(
    auth_client: TestClient, endpoint: str, payload: dict[str, object]
):
    with TestClient(app) as anon_client:
        assert anon_client.post(endpoint, json=payload).status_code == 401

    assert (
        auth_client.post(
            endpoint,
            json=payload,
            headers={"Sec-Fetch-Site": "cross-site"},
        ).status_code
        == 403
    )


def test_generate_caption_returns_422_when_gemini_returns_empty(
    mocker, auth_client: TestClient, monkeypatch
):
    monkeypatch.setattr(CONFIG.gemini, "api_key", SecretStr("fake-gemini-key"))
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"ocr_text": "some text"}),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.generate_caption_from_text",
        return_value="   ",
    )
    resp = auth_client.post(
        "/api/media/generate-caption",
        json={"path": f"{PHOTOS_PATH}/a.jpg"},
    )
    assert resp.status_code == 422


def test_pwa_assets_are_public_and_return_404_when_missing(
    monkeypatch, tmp_path, auth_client: TestClient
):
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    monkeypatch.setattr(web_app_module, "FRONTEND_DIST_DIR", dist_dir)

    assets = [
        ("/manifest.webmanifest", "application/manifest+json", b'{"name":"Meme Bot"}'),
        ("/icon.svg", "image/svg+xml", b"<svg></svg>"),
        ("/icon-192.png", "image/png", b"\x89PNG\r\n\x1a\n"),
        ("/icon-512.png", "image/png", b"\x89PNG\r\n\x1a\n"),
    ]

    with TestClient(app) as anon_client:
        # Absent files return 404 (not 303 redirect and not SPA HTML)
        for route, _mime, _content in assets:
            missing_anon = anon_client.get(route, follow_redirects=False)
            assert missing_anon.status_code == 404
            missing_auth = auth_client.get(route, follow_redirects=False)
            assert missing_auth.status_code == 404

        # Present files return 200 with expected content-type without auth
        for route, mime, content in assets:
            (dist_dir / route.lstrip("/")).write_bytes(content)

        for route, mime, content in assets:
            resp = anon_client.get(route, follow_redirects=False)
            assert resp.status_code == 200
            assert resp.headers["content-type"].startswith(mime)
            assert resp.content == content


def test_gzip_compresses_large_json_and_bypasses_sse_stream(
    mocker, auth_client: TestClient
):
    large_events = [
        {
            "timestamp": f"2026-12-06T10:{i:02d}:00+00:00",
            "action": "push_post",
            "origin": "web",
            "actor": "admin",
            "items": [
                {
                    "path": f"{PHOTOS_PATH}/processed_{i}.jpg",
                    "name": f"processed_{i}.jpg",
                    "media_type": "photo",
                    "submitter": {"source": "@memes"},
                }
            ],
            "extra": {"note": f"Repeated event payload entry {i} " * 4},
        }
        for i in range(15)
    ]
    mocker.patch(
        "telegram_auto_poster.web.app._get_events_payload",
        new=mocker.AsyncMock(
            return_value={
                "items": large_events,
                "page": 1,
                "per_page": 50,
                "total_pages": 1,
                "total_items": len(large_events),
                "origins": ["web"],
            }
        ),
    )

    resp_json = auth_client.get("/api/events", headers={"Accept-Encoding": "gzip"})
    assert resp_json.status_code == 200
    assert resp_json.headers.get("content-encoding") == "gzip"
    assert len(resp_json.json()["items"]) == 15

    mocker.patch(
        "telegram_auto_poster.web.app._get_stream_snapshot",
        new=mocker.AsyncMock(
            return_value={
                "suggestions_count": 1,
                "posts_count": 2,
                "batch_count": 0,
                "scheduled_count": 0,
                "trash_count": 0,
                "latest_event_ts": None,
            }
        ),
    )
    resp_sse = auth_client.get(
        "/api/stream?once=1", headers={"Accept-Encoding": "gzip"}
    )
    assert resp_sse.status_code == 200
    assert resp_sse.headers["content-type"].startswith("text/event-stream")
    assert "content-encoding" not in resp_sse.headers


def test_immutable_assets_and_nocache_spa_shell(monkeypatch, tmp_path):
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text(
        "<!doctype html><html><head></head><body>ok</body></html>", encoding="utf-8"
    )
    (assets_dir / "index-abc123.js").write_text(
        "console.log('cached asset');", encoding="utf-8"
    )

    monkeypatch.setattr(web_app_module, "FRONTEND_DIST_DIR", dist_dir)
    monkeypatch.setattr(web_app_module, "FRONTEND_INDEX", dist_dir / "index.html")
    web_app_module._FRONTEND_INDEX_CACHE.clear()

    asset_route = next(
        route
        for route in app.routes
        if getattr(route, "name", None) == "frontend_assets"
    )
    monkeypatch.setattr(asset_route.app, "directory", str(assets_dir))
    monkeypatch.setattr(asset_route.app, "all_directories", [str(assets_dir)])

    with TestClient(app) as client:
        html_resp = client.get("/login")
        assert html_resp.status_code == 200
        assert html_resp.headers.get("cache-control") == "no-cache"

        asset_resp = client.get("/assets/index-abc123.js")
        assert asset_resp.status_code == 200
        assert (
            asset_resp.headers.get("cache-control")
            == "public, max-age=31536000, immutable"
        )


@pytest.mark.asyncio
async def test_posts_counts_cache_and_single_flight_coalescing(mocker):
    class _MemCache:
        def __init__(self) -> None:
            self.store: dict[str, str] = {}
            self.get_calls: list[str] = []

        async def get(self, key: str) -> str | None:
            self.get_calls.append(key)
            return self.store.get(key)

        async def setex(self, key: str, _ttl: int, value: str) -> None:
            self.store[key] = value

        async def delete(self, *keys: str) -> None:
            for key in keys:
                self.store.pop(key, None)

    mem_cache = _MemCache()
    mocker.patch(
        "telegram_auto_poster.web.app.get_async_redis_client",
        return_value=mem_cache,
    )

    list_calls = 0

    async def slow_list_media(_prefix: str, **_kwargs):
        nonlocal list_calls
        list_calls += 1
        await asyncio.sleep(0.02)
        return [f"{PHOTOS_PATH}/processed_1.jpg", f"{PHOTOS_PATH}/processed_2.jpg"]

    mocker.patch(
        "telegram_auto_poster.web.app._list_media", side_effect=slow_list_media
    )
    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(
            return_value=[
                (f"{PHOTOS_PATH}/processed_1.jpg", {"user_id": 77}),
                (f"{PHOTOS_PATH}/processed_2.jpg", {"source": "@memes"}),
            ]
        ),
    )

    # Concurrent cold misses coalesce into a single rebuild
    res_a, res_b = await asyncio.gather(
        web_app_module._collect_all_post_summary_groups(),
        web_app_module._collect_all_post_summary_groups(),
    )
    assert list_calls == 1
    assert len(res_a) == 2 and len(res_b) == 2

    # Lightweight counts read hits ONLY the counts key, not the full summary blob
    mem_cache.get_calls.clear()
    (
        posts_count,
        suggestions_count,
    ) = await web_app_module._get_post_and_suggestion_counts()
    assert (posts_count, suggestions_count) == (1, 1)
    assert mem_cache.get_calls == [web_app_module._posts_counts_cache_key()]

    # Invalidation clears both keys
    await web_app_module._invalidate_posts_summary_cache()
    assert mem_cache.store == {}
