from __future__ import annotations

import importlib
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from loguru import logger
from miniopy_async.error import S3Error
from telegram.error import TelegramError
from valkey.exceptions import ValkeyError

from telegram_auto_poster.config import (
    PHOTOS_PATH,
    SCHEDULED_PATH,
    TRASH_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.general import MinioError, TelegramMediaError
from telegram_auto_poster.utils.timezone import parse_to_utc_timestamp

web_app_module = importlib.import_module("telegram_auto_poster.web.app")


def test_events_api_filters_server_side_and_returns_all_origins(
    mocker, auth_client: TestClient
):
    history = [
        {
            "timestamp": "2026-03-08T12:00:00+00:00",
            "action": "push",
            "origin": "posts",
            "actor_username": "alice",
            "items": [{"path": "photos/processed_cat.jpg", "media_type": "photo"}],
            "extra": {"note": "alpha"},
        },
        {
            "timestamp": "2026-03-08T11:00:00+00:00",
            "action": "batch_send",
            "origin": "batch",
            "actor_username": "bob",
            "items": [{"path": "photos/batch_dog.jpg", "media_type": "photo"}],
            "extra": {},
        },
        {
            "timestamp": "2026-03-08T10:00:00+00:00",
            "action": "job_run",
            "origin": "jobs",
            "actor_id": 1,
            "items": [],
            "extra": {"job_name": "ocr_missing_images"},
        },
    ]
    mocker.patch(
        "telegram_auto_poster.web.app.get_event_history_count",
        new=mocker.AsyncMock(return_value=len(history)),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_event_history",
        new=mocker.AsyncMock(return_value=history),
    )

    resp = auth_client.get("/api/events", params={"origin": "jobs", "q": "ocr"})
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["total_items"] == 1
    assert payload["origins"] == ["batch", "jobs", "posts"]
    assert payload["items"][0]["action"] == "job_run"
    assert payload["items"][0]["origin"] == "jobs"

    # Searching by item filename matches across all stored events
    resp_q = auth_client.get("/api/events", params={"q": "batch_dog"})
    assert resp_q.status_code == 200
    assert resp_q.json()["total_items"] == 1
    assert resp_q.json()["items"][0]["origin"] == "batch"


def test_queue_and_manual_schedule_accept_iso8601_and_legacy_datetimes(
    mocker, auth_client: TestClient
):
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch("telegram_auto_poster.web.app.get_scheduled_time", return_value=100)
    add_sched = mocker.patch("telegram_auto_poster.web.app.add_scheduled_post")
    rec_sched = mocker.patch(
        "telegram_auto_poster.web.app.stats.record_scheduled",
        new=mocker.AsyncMock(),
    )

    iso_dt = "2026-03-08T14:00:00+00:00"
    resp = auth_client.post(
        "/api/queue/schedule",
        json={"path": f"{SCHEDULED_PATH}/processed.jpg", "scheduled_at": iso_dt},
    )
    assert resp.status_code == 200
    expected_ts = parse_to_utc_timestamp(iso_dt)
    add_sched.assert_called_once_with(expected_ts, f"{SCHEDULED_PATH}/processed.jpg")
    rec_sched.assert_awaited_once_with(expected_ts, is_reschedule=True)

    # Manual schedule with Z-suffix ISO-8601
    sched_at = mocker.patch(
        "telegram_auto_poster.web.app._schedule_post_at",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(return_value=[(f"{PHOTOS_PATH}/batch_1.jpg", {})]),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )
    resp_manual = auth_client.post(
        "/api/batch/manual-schedule",
        json={
            "paths": [f"{PHOTOS_PATH}/batch_1.jpg"],
            "scheduled_at": "2026-03-08T14:00:00Z",
            "origin": "batch",
        },
    )
    assert resp_manual.status_code == 200
    sched_at.assert_awaited_once_with(f"{PHOTOS_PATH}/batch_1.jpg", expected_ts)

    # Invalid datetime returns 400 invalid_datetime
    bad = auth_client.post(
        "/api/queue/schedule",
        json={"path": f"{SCHEDULED_PATH}/processed.jpg", "scheduled_at": "not-a-date"},
    )
    assert bad.status_code == 400
    assert bad.json()["detail"] == "invalid_datetime"


def test_ok_post_aborts_before_delete_on_upload_failure_and_preserves_full_metadata(
    mocker, auth_client: TestClient, tmp_path
):
    tmp_img = tmp_path / "processed_1.jpg"
    tmp_img.write_bytes(b"imgdata")

    # 1. Double-batching is rejected with 400
    resp_double = auth_client.post(
        "/api/actions",
        json={"action": "ok", "origin": "posts", "path": f"{PHOTOS_PATH}/batch_1.jpg"},
    )
    assert resp_double.status_code == 400

    # 2. Upload returning False -> HTTP 502 and original file NOT deleted
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(
            return_value={
                "source": "@channel_only",
                "caption": "keep me",
                "hash": "deadbeef",
                "ocr_text": "meme text",
                "ocr_status": "ok",
            }
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_review_message",
        new=mocker.AsyncMock(return_value=(100, 200)),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.download_from_minio",
        new=mocker.AsyncMock(return_value=(str(tmp_img), "image/jpeg")),
    )
    mocker.patch("telegram_auto_poster.web.app.cleanup_temp_file")
    upload_mock = mocker.patch(
        "telegram_auto_poster.web.app.storage.upload_file",
        new=mocker.AsyncMock(return_value=False),
    )
    delete_mock = mocker.patch(
        "telegram_auto_poster.web.app.storage.delete_file",
        new=mocker.AsyncMock(return_value=True),
    )
    store_meta = mocker.patch(
        "telegram_auto_poster.web.app.storage.store_submission_metadata",
        new=mocker.AsyncMock(),
    )
    store_review = mocker.patch(
        "telegram_auto_poster.web.app.storage.store_review_message",
        new=mocker.AsyncMock(),
    )

    resp_fail = auth_client.post(
        "/api/actions",
        json={
            "action": "ok",
            "origin": "posts",
            "path": f"{PHOTOS_PATH}/processed_1.jpg",
        },
    )
    assert resp_fail.status_code == 502
    upload_mock.assert_awaited_once()
    delete_mock.assert_not_awaited()

    # 3. Upload returning True -> preserves full metadata + review message, tolerates TelegramError on caption edit
    upload_mock.return_value = True
    mocker.patch(
        "telegram_auto_poster.web.app.bot",
        new=SimpleNamespace(
            edit_message_caption=mocker.AsyncMock(
                side_effect=TelegramError("message not found")
            )
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.stats.record_added_to_batch",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._record_event",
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
    store_meta.assert_awaited_once()
    assert store_meta.await_args.args[0] == f"{PHOTOS_PATH}/batch_processed_1.jpg"
    assert store_meta.await_args.kwargs["caption"] == "keep me"
    assert store_meta.await_args.kwargs["source"] == "@channel_only"
    assert store_meta.await_args.kwargs["media_hash"] == "deadbeef"
    assert store_meta.await_args.kwargs["ocr_text"] == "meme text"
    store_review.assert_awaited_once_with(
        f"{PHOTOS_PATH}/batch_processed_1.jpg", 100, 200
    )
    delete_mock.assert_awaited_once_with(
        f"{PHOTOS_PATH}/processed_1.jpg", "telegram-auto-poster"
    )


def test_prefix_validation_prevents_self_delete_on_schedule_and_unschedule(
    mocker, auth_client: TestClient
):
    move_file = mocker.patch(
        "telegram_auto_poster.web.app.storage.move_file",
        new=mocker.AsyncMock(return_value=True),
    )

    # Unscheduling a non-scheduled path must be rejected with 400
    bad_unsched = auth_client.post(
        "/api/queue/unschedule",
        json={"path": f"{PHOTOS_PATH}/processed_1.jpg"},
    )
    assert bad_unsched.status_code == 400
    move_file.assert_not_awaited()

    # Scheduling an already-scheduled path must be rejected with 400
    bad_sched = auth_client.post(
        "/api/actions",
        json={
            "action": "schedule",
            "origin": "posts",
            "path": f"{SCHEDULED_PATH}/already.jpg",
        },
    )
    assert bad_sched.status_code == 400
    move_file.assert_not_awaited()

    # Rescheduling a non-scheduled or missing queue path is rejected
    assert (
        auth_client.post(
            "/api/queue/schedule",
            json={
                "path": f"{PHOTOS_PATH}/not_scheduled.jpg",
                "scheduled_at": "2026-03-08T14:00:00Z",
            },
        ).status_code
        == 400
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    assert (
        auth_client.post(
            "/api/queue/schedule",
            json={
                "path": f"{SCHEDULED_PATH}/missing.jpg",
                "scheduled_at": "2026-03-08T14:00:00Z",
            },
        ).status_code
        == 404
    )


def test_batch_and_trash_pagination_group_before_slicing_and_single_purge(
    mocker, auth_client: TestClient, monkeypatch
):
    monkeypatch.setattr(web_app_module, "ITEMS_PER_PAGE", 2)

    # 3 items: 1 photo + 1 video sharing group_id "g_mixed", plus 2 single photos -> 3 groups total
    batch_objects = [
        f"{PHOTOS_PATH}/batch_1.jpg",
        f"{PHOTOS_PATH}/batch_2.jpg",
        f"{PHOTOS_PATH}/batch_3.jpg",
        f"{VIDEOS_PATH}/batch_1.mp4",
    ]
    meta_map = {
        "batch_1.jpg": {"group_id": "g_mixed", "caption": "mixed"},
        "batch_1.mp4": {"group_id": "g_mixed", "caption": "mixed"},
        "batch_2.jpg": {"caption": "single 2"},
        "batch_3.jpg": {"caption": "single 3"},
    }
    mocker.patch(
        "telegram_auto_poster.web.app._list_media",
        new=mocker.AsyncMock(return_value=batch_objects),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(side_effect=lambda name: meta_map.get(name)),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_presigned_url",
        new=mocker.AsyncMock(side_effect=lambda obj: f"http://cdn/{obj}"),
    )

    page1 = auth_client.get("/api/batch", params={"page": 1}).json()
    page2 = auth_client.get("/api/batch", params={"page": 2}).json()
    assert page1["total_items"] == 3
    assert page1["total_pages"] == 2
    all_groups = page1["items"] + page2["items"]
    mixed_groups = [g for g in all_groups if g.get("group_id") == "g_mixed"]
    assert len(mixed_groups) == 1
    assert mixed_groups[0]["count"] == 2

    # Trash calls purge_expired_trash ONCE per request and groups before paginating
    purge_mock = mocker.patch(
        "telegram_auto_poster.web.app.purge_expired_trash",
        new=mocker.AsyncMock(),
    )
    trash_objects = [
        f"{TRASH_PATH}/{PHOTOS_PATH}/t1.jpg",
        f"{TRASH_PATH}/{VIDEOS_PATH}/t1.mp4",
        f"{TRASH_PATH}/{PHOTOS_PATH}/t2.jpg",
    ]
    trash_meta = {
        "t1.jpg": {
            "group_id": "tg1",
            "trashed_at": "2026-03-08T10:00:00+00:00",
            "trash_expires_at": "2026-03-09T10:00:00+00:00",
        },
        "t1.mp4": {
            "group_id": "tg1",
            "trashed_at": "2026-03-08T10:00:00+00:00",
            "trash_expires_at": "2026-03-09T10:00:00+00:00",
        },
        "t2.jpg": {
            "trashed_at": "2026-03-08T11:00:00+00:00",
            "trash_expires_at": "2026-03-09T11:00:00+00:00",
        },
    }
    mocker.patch(
        "telegram_auto_poster.web.app._list_trash_media",
        new=mocker.AsyncMock(return_value=trash_objects),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(side_effect=lambda name: trash_meta.get(name)),
    )

    trash_resp = auth_client.get("/api/trash", params={"page": 1})
    assert trash_resp.status_code == 200
    trash_payload = trash_resp.json()
    assert trash_payload["total_items"] == 2
    assert purge_mock.await_count == 1
    grouped_trash = [g for g in trash_payload["items"] if g.get("group_id") == "tg1"]
    assert len(grouped_trash) == 1
    assert grouped_trash[0]["count"] == 2


@pytest.mark.asyncio
async def test_grouped_suggestions_count_and_hydrate_url_alignment(mocker):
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

    async def fake_meta(name: str):
        if name in {"processed_s1.jpg", "processed_s2.jpg"}:
            return {"user_id": 42, "group_id": "sg1"}
        return {"source": "@chan"}

    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(side_effect=fake_meta),
    )

    assert await web_app_module._get_suggestions_count() == 1
    assert await web_app_module._get_posts_count() == 1

    # WEB-15: malformed entry in group must not shift URLs of subsequent items
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_presigned_url",
        new=mocker.AsyncMock(side_effect=lambda p: f"https://cdn/{p}"),
    )
    hydrated = await web_app_module._hydrate_post_groups(
        [
            {
                "items": [
                    {"name": "corrupt_no_path"},
                    {"path": "photos/a.jpg", "name": "a.jpg", "kind": "image"},
                    {"path": "photos/b.jpg", "name": "b.jpg", "kind": "image"},
                ],
                "caption": "cap",
            }
        ]
    )
    assert len(hydrated) == 1
    assert [it["url"] for it in hydrated[0]["items"]] == [
        "https://cdn/photos/a.jpg",
        "https://cdn/photos/b.jpg",
    ]


@pytest.mark.asyncio
async def test_batch_counter_consistency_dedup_and_remove_batch_validation(
    mocker, auth_client: TestClient, tmp_path
):
    assert web_app_module._normalize_paths(
        "photos/a.jpg", ["photos/a.jpg", "photos/b.jpg", "  ", "photos/b.jpg"]
    ) == ["photos/a.jpg", "photos/b.jpg"]

    # _remove_batch rejects non-batch paths (400) and missing objects (404)
    assert (
        auth_client.post(
            "/api/actions",
            json={
                "action": "remove_batch",
                "origin": "batch",
                "path": f"{PHOTOS_PATH}/processed_not_batch.jpg",
            },
        ).status_code
        == 400
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    assert (
        auth_client.post(
            "/api/actions",
            json={
                "action": "remove_batch",
                "origin": "batch",
                "path": f"{PHOTOS_PATH}/batch_missing.jpg",
            },
        ).status_code
        == 404
    )

    # _finalize_post decrements batch_count for batch items and tolerates TelegramError
    img = tmp_path / "batch_x.jpg"
    img.write_bytes(b"abc")
    decr = mocker.patch(
        "telegram_auto_poster.web.app.decrement_batch_count",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_review_message",
        new=mocker.AsyncMock(return_value=(1, 2)),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.delete_file",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch("telegram_auto_poster.web.app.add_approved_hash")
    mocker.patch(
        "telegram_auto_poster.web.app.stats.record_approved",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.bot",
        new=SimpleNamespace(
            edit_message_caption=mocker.AsyncMock(side_effect=TelegramError("too old"))
        ),
    )

    await web_app_module._finalize_post(
        {
            "file_name": "batch_x.jpg",
            "media_type": "photo",
            "temp_path": str(img),
            "meta": {"hash": "abc", "source": "@s"},
            "path": f"{PHOTOS_PATH}/batch_x.jpg",
        },
        1,
    )
    decr.assert_awaited_once_with(1)

    # _notok_post on a batch item decrements batch_count too
    decr.reset_mock()
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"source": "@s"}),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.move_to_trash",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.stats.record_rejected",
        new=mocker.AsyncMock(),
    )
    await web_app_module._notok_post(f"{PHOTOS_PATH}/batch_x.jpg")
    decr.assert_awaited_once_with(1)

    # _restore_trash_items invalidates posts summary cache and restores batch count for batch items
    inv = mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )
    incr = mocker.patch(
        "telegram_auto_poster.web.app.increment_batch_count",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.restore_from_trash",
        new=mocker.AsyncMock(return_value=f"{PHOTOS_PATH}/batch_x.jpg"),
    )
    resp = auth_client.post(
        "/api/trash/restore",
        json={"paths": [f"{TRASH_PATH}/{PHOTOS_PATH}/batch_x.jpg"]},
    )
    assert resp.status_code == 200
    inv.assert_awaited_once()
    incr.assert_awaited_once()


def test_send_batch_error_reporting_push_none_and_domain_error_mapping(
    mocker, auth_client: TestClient
):
    # 1. _send_batch_now returns 502 and does NOT log a false batch_send event when all chunks fail
    mocker.patch(
        "telegram_auto_poster.web.app._gather_batch",
        new=mocker.AsyncMock(
            return_value=[{"items": [{"path": f"{PHOTOS_PATH}/batch_a.jpg"}]}]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(return_value=[(f"{PHOTOS_PATH}/batch_a.jpg", {})]),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._push_post_group",
        new=mocker.AsyncMock(side_effect=TelegramMediaError("telegram down")),
    )
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )
    inv = mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )

    resp = auth_client.post("/api/batch/send", json={})
    assert resp.status_code == 502
    record_event.assert_not_awaited()
    inv.assert_awaited_once()

    # 2. _push_post handles (None, None) download cleanly -> 502 (no TypeError) & logs formatted path
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value=None),
    )
    mocker.patch("telegram_auto_poster.web.app.get_scheduled_time", return_value=None)
    mocker.patch(
        "telegram_auto_poster.web.app.download_from_minio",
        new=mocker.AsyncMock(return_value=(None, None)),
    )
    log_lines: list[str] = []
    sink_id = logger.add(lambda msg: log_lines.append(str(msg)), level="WARNING")
    try:
        resp_empty = auth_client.post(
            "/api/actions",
            json={
                "action": "push",
                "origin": "posts",
                "path": f"{PHOTOS_PATH}/processed_empty.jpg",
            },
        )
    finally:
        logger.remove(sink_id)
    assert resp_empty.status_code == 502
    assert any(f"{PHOTOS_PATH}/processed_empty.jpg" in line for line in log_lines)
    assert not any("%s" in line for line in log_lines)

    # 3. Domain errors map cleanly to 400 / 404 / 502 / 503
    mocker.patch(
        "telegram_auto_poster.web.app.restore_from_trash",
        new=mocker.AsyncMock(side_effect=ValueError("Invalid media path")),
    )
    assert (
        auth_client.post(
            "/api/trash/restore", json={"paths": ["../escape.jpg"]}
        ).status_code
        == 400
    )

    mocker.patch(
        "telegram_auto_poster.web.app.download_from_minio",
        new=mocker.AsyncMock(side_effect=MinioError("File not found: photos/x.jpg")),
    )
    assert (
        auth_client.post(
            "/api/actions",
            json={"action": "push", "origin": "posts", "path": f"{PHOTOS_PATH}/x.jpg"},
        ).status_code
        == 404
    )

    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(
            side_effect=S3Error(
                "NoSuchKey", "missing", "res", "req", "host", response=None
            )
        ),
    )
    assert (
        auth_client.post(
            "/api/actions",
            json={
                "action": "remove_batch",
                "origin": "batch",
                "path": f"{PHOTOS_PATH}/batch_x.jpg",
            },
        ).status_code
        == 404
    )

    mocker.patch(
        "telegram_auto_poster.web.app.store_selected_chats",
        new=mocker.AsyncMock(side_effect=ValkeyError("redis down")),
    )
    assert (
        auth_client.post(
            "/api/settings/channels", json={"selected_chats": ["@chan"]}
        ).status_code
        == 503
    )


@pytest.mark.asyncio
async def test_push_post_group_returns_empty_without_recording_stats_when_no_items(
    mocker,
):
    mocker.patch(
        "telegram_auto_poster.web.app.prepare_group_items",
        new=mocker.AsyncMock(return_value=([], "")),
    )
    send_group = mocker.patch(
        "telegram_auto_poster.web.app.send_group_media",
        new=mocker.AsyncMock(),
    )
    rec_pub = mocker.patch(
        "telegram_auto_poster.web.app.stats.record_post_published",
        new=mocker.AsyncMock(),
    )

    result = await web_app_module._push_post_group(
        [f"{PHOTOS_PATH}/a.jpg", f"{PHOTOS_PATH}/b.jpg"]
    )
    assert result == []
    send_group.assert_not_awaited()
    rec_pub.assert_not_awaited()


def test_reset_events_logs_formatted_user_id(mocker, auth_client: TestClient):
    mocker.patch(
        "telegram_auto_poster.web.app.clear_event_history",
        new=mocker.AsyncMock(),
    )
    messages: list[str] = []
    sink_id = logger.add(lambda msg: messages.append(str(msg)), level="INFO")
    try:
        resp = auth_client.post("/api/events/reset", json={})
    finally:
        logger.remove(sink_id)
    assert resp.status_code == 200
    assert any("Event history reset by user 1" in m for m in messages)
    assert not any("%s" in m for m in messages)
