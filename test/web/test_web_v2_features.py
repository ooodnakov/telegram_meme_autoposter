from __future__ import annotations

import datetime
import importlib
from io import BytesIO
from pathlib import Path

import fakeredis
import pytest
import telegram_auto_poster.config as config_module
from fastapi.testclient import TestClient
from PIL import Image
from telegram_auto_poster.config import (
    PHOTOS_PATH,
    SCHEDULED_PATH,
    VIDEOS_PATH,
)
from telegram_auto_poster.utils.timezone import UTC, now_utc
from telegram_auto_poster.web.app import app

web_app_module = importlib.import_module("telegram_auto_poster.web.app")


def _make_png_bytes(color: tuple[int, int, int, int] = (255, 0, 0, 200)) -> bytes:
    buf = BytesIO()
    img = Image.new("RGBA", (32, 32), color)
    try:
        img.save(buf, format="PNG")
    finally:
        img.close()
    return buf.getvalue()


@pytest.mark.asyncio
async def test_video_poster_url_hydration_and_media_route(
    mocker, auth_client: TestClient
):
    mocker.patch(
        "telegram_auto_poster.web.app._list_media",
        new=mocker.AsyncMock(
            return_value=[
                f"{VIDEOS_PATH}/processed_clip1.mp4",
                f"{VIDEOS_PATH}/processed_clip2.mp4",
                f"{PHOTOS_PATH}/processed_pic.jpg",
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"source": "@memes"}),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_presigned_url",
        new=mocker.AsyncMock(side_effect=lambda p: f"http://cdn/{p}"),
    )
    list_files = mocker.patch(
        "telegram_auto_poster.web.app.storage.list_files",
        new=mocker.AsyncMock(return_value=["posters/processed_clip1.webp"]),
    )

    resp = auth_client.get("/api/posts")
    assert resp.status_code == 200
    items_by_path = {
        group["items"][0]["path"]: group["items"][0] for group in resp.json()["items"]
    }
    assert (
        items_by_path[f"{VIDEOS_PATH}/processed_clip1.mp4"]["poster_url"]
        == "/media/posters/processed_clip1.webp"
    )
    assert items_by_path[f"{VIDEOS_PATH}/processed_clip2.mp4"]["poster_url"] is None
    assert "poster_url" not in items_by_path[f"{PHOTOS_PATH}/processed_pic.jpg"]
    list_files.assert_awaited_once()

    # /media/{path} serves posters/ and rejects traversal or unknown prefixes
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=True),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_object_data",
        new=mocker.AsyncMock(return_value=b"WEBP_BYTES"),
    )
    poster_resp = auth_client.get("/media/posters/processed_clip1.webp")
    assert poster_resp.status_code == 200
    assert poster_resp.headers["content-type"].startswith("image/webp")
    assert poster_resp.content == b"WEBP_BYTES"

    assert auth_client.get("/media/secrets/key.txt").status_code == 400
    mocker.patch(
        "telegram_auto_poster.web.app.storage.file_exists",
        new=mocker.AsyncMock(return_value=False),
    )
    assert auth_client.get("/media/posters/missing.webp").status_code == 404


def test_posts_age_filter_buckets(mocker, auth_client: TestClient):
    now = now_utc()
    groups = [
        {
            "items": [
                {
                    "path": f"{PHOTOS_PATH}/processed_fresh.jpg",
                    "name": "processed_fresh.jpg",
                    "kind": "image",
                    "timestamp": (now - datetime.timedelta(hours=4)).isoformat(),
                }
            ],
            "count": 1,
            "is_group": False,
            "source": "@a",
            "timestamp": (now - datetime.timedelta(hours=4)).isoformat(),
        },
        {
            "items": [
                {
                    "path": f"{PHOTOS_PATH}/processed_week.jpg",
                    "name": "processed_week.jpg",
                    "kind": "image",
                    "timestamp": (now - datetime.timedelta(days=3)).isoformat(),
                }
            ],
            "count": 1,
            "is_group": False,
            "source": "@a",
            "timestamp": (now - datetime.timedelta(days=3)).isoformat(),
        },
        {
            "items": [
                {
                    "path": f"{PHOTOS_PATH}/processed_month.jpg",
                    "name": "processed_month.jpg",
                    "kind": "image",
                    "timestamp": (now - datetime.timedelta(days=15)).isoformat(),
                }
            ],
            "count": 1,
            "is_group": False,
            "source": "@a",
            "timestamp": (now - datetime.timedelta(days=15)).isoformat(),
        },
        {
            "items": [
                {
                    "path": f"{PHOTOS_PATH}/processed_ancient.jpg",
                    "name": "processed_ancient.jpg",
                    "kind": "image",
                    "timestamp": (now - datetime.timedelta(days=45)).isoformat(),
                }
            ],
            "count": 1,
            "is_group": False,
            "source": "@a",
            "timestamp": (now - datetime.timedelta(days=45)).isoformat(),
        },
    ]
    mocker.patch(
        "telegram_auto_poster.web.app._collect_post_summary_groups",
        new=mocker.AsyncMock(return_value=groups),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._hydrate_post_groups",
        new=mocker.AsyncMock(side_effect=lambda gs: list(gs)),
    )

    def _paths_for(age: str) -> list[str]:
        r = auth_client.get("/api/posts", params={"age": age})
        assert r.status_code == 200
        return [g["items"][0]["name"] for g in r.json()["items"]]

    assert _paths_for("24h") == ["processed_fresh.jpg"]
    assert _paths_for("7d") == ["processed_fresh.jpg", "processed_week.jpg"]
    assert _paths_for("30d") == [
        "processed_fresh.jpg",
        "processed_week.jpg",
        "processed_month.jpg",
    ]
    assert _paths_for("older_30d") == ["processed_ancient.jpg"]
    assert len(_paths_for("invalid_value")) == 4


def test_posts_purge_stale_moves_old_pending_items_to_trash(
    mocker, auth_client: TestClient
):
    now = now_utc()
    old_ts = (now - datetime.timedelta(days=40)).isoformat()
    fresh_ts = (now - datetime.timedelta(days=2)).isoformat()

    mocker.patch(
        "telegram_auto_poster.web.app.storage.list_files",
        new=mocker.AsyncMock(
            side_effect=[
                [
                    f"{PHOTOS_PATH}/processed_old.jpg",
                    f"{PHOTOS_PATH}/processed_fresh.jpg",
                    f"{PHOTOS_PATH}/batch_old.jpg",
                ],
                [f"{VIDEOS_PATH}/processed_old_vid.mp4"],
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(
            return_value=[
                (f"{PHOTOS_PATH}/processed_old.jpg", {"timestamp": old_ts}),
                (f"{PHOTOS_PATH}/processed_fresh.jpg", {"timestamp": fresh_ts}),
                (f"{VIDEOS_PATH}/processed_old_vid.mp4", None),
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._stat_object_last_modified",
        new=mocker.AsyncMock(return_value=now - datetime.timedelta(days=45)),
    )
    move_trash = mocker.patch(
        "telegram_auto_poster.web.app.move_to_trash",
        new=mocker.AsyncMock(),
    )
    invalidate = mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )

    resp = auth_client.post("/api/posts/purge-stale", json={"older_than_days": 30})
    assert resp.status_code == 200
    assert resp.json() == {
        "status": "ok",
        "trashed_count": 2,
        "older_than_days": 30,
    }
    assert [call.args[0] for call in move_trash.await_args_list] == [
        f"{PHOTOS_PATH}/processed_old.jpg",
        f"{VIDEOS_PATH}/processed_old_vid.mp4",
    ]
    invalidate.assert_awaited_once()
    record_event.assert_awaited_once()
    assert record_event.await_args.args[0] == "posts_purge_stale"

    assert (
        auth_client.post(
            "/api/posts/purge-stale", json={"older_than_days": 0}
        ).status_code
        == 422
    )


def test_queue_pause_and_reorder_endpoints(mocker, auth_client: TestClient):
    fake_redis = fakeredis.FakeRedis(decode_responses=True)
    mocker.patch(
        "telegram_auto_poster.utils.db.get_redis_client", return_value=fake_redis
    )
    mocker.patch(
        "telegram_auto_poster.utils.scheduler.get_redis_client",
        return_value=fake_redis,
    )

    # Initial unpaused state
    get_resp = auth_client.get("/api/queue/pause")
    assert get_resp.status_code == 200
    assert get_resp.json() == {
        "paused": False,
        "paused_until": None,
        "indefinite": False,
    }

    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )

    # Pause 2 hours
    pause_2h = auth_client.post(
        "/api/queue/pause",
        json={"paused": True, "duration_hours": 2},
    )
    assert pause_2h.status_code == 200
    body_2h = pause_2h.json()
    assert body_2h["status"] == "ok"
    assert body_2h["paused"] is True
    assert body_2h["indefinite"] is False
    assert isinstance(body_2h["paused_until"], int)

    # Pause until tomorrow
    pause_tmw = auth_client.post(
        "/api/queue/pause",
        json={"paused": True, "until_tomorrow": True},
    )
    assert pause_tmw.status_code == 200
    assert pause_tmw.json()["paused"] is True
    assert isinstance(pause_tmw.json()["paused_until"], int)

    # Pause indefinitely
    pause_indef = auth_client.post(
        "/api/queue/pause",
        json={"paused": True, "indefinite": True},
    )
    assert pause_indef.status_code == 200
    assert pause_indef.json() == {
        "status": "ok",
        "paused": True,
        "paused_until": None,
        "indefinite": True,
    }
    assert auth_client.get("/api/queue/pause").json()["indefinite"] is True

    # Resume
    resume = auth_client.post("/api/queue/pause", json={"paused": False})
    assert resume.status_code == 200
    assert resume.json() == {
        "status": "ok",
        "paused": False,
        "paused_until": None,
        "indefinite": False,
    }

    # Reorder validation and delegation
    assert auth_client.post("/api/queue/reorder", json={"paths": []}).status_code == 400
    assert (
        auth_client.post(
            "/api/queue/reorder",
            json={"paths": [f"{PHOTOS_PATH}/not_scheduled.jpg"]},
        ).status_code
        == 400
    )

    reorder_mock = mocker.patch(
        "telegram_auto_poster.web.app.reorder_scheduled_posts",
        return_value=[
            (f"{SCHEDULED_PATH}/b.jpg", 1000),
            (f"{SCHEDULED_PATH}/a.jpg", 2000),
        ],
    )
    reorder_resp = auth_client.post(
        "/api/queue/reorder",
        json={
            "paths": [
                f"{SCHEDULED_PATH}/b.jpg",
                f"{SCHEDULED_PATH}/a.jpg",
            ]
        },
    )
    assert reorder_resp.status_code == 200
    assert reorder_resp.json() == {"status": "ok", "count": 2}
    reorder_mock.assert_called_once_with(
        [f"{SCHEDULED_PATH}/b.jpg", f"{SCHEDULED_PATH}/a.jpg"]
    )
    assert record_event.await_count == 5


def test_batch_schedule_all_schedules_consecutive_slots(
    mocker, auth_client: TestClient
):
    mocker.patch(
        "telegram_auto_poster.web.app._collect_batch_summary_groups",
        new=mocker.AsyncMock(
            return_value=[
                {
                    "items": [{"path": f"{PHOTOS_PATH}/batch_1.jpg"}],
                },
                {
                    "items": [{"path": f"{VIDEOS_PATH}/batch_2.mp4"}],
                },
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.web.app._get_metas_for_paths",
        new=mocker.AsyncMock(
            return_value=[
                (f"{PHOTOS_PATH}/batch_1.jpg", {"caption": "one"}),
                (f"{VIDEOS_PATH}/batch_2.mp4", {"caption": "two"}),
            ]
        ),
    )
    mocker.patch("telegram_auto_poster.web.app.get_scheduled_posts", return_value=[])
    slot_1 = datetime.datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    slot_2 = datetime.datetime(2026, 12, 8, 13, 0, tzinfo=UTC)
    mocker.patch(
        "telegram_auto_poster.web.app.find_next_available_slot",
        side_effect=[slot_1, slot_2],
    )
    sched_at = mocker.patch(
        "telegram_auto_poster.web.app._schedule_post_at",
        new=mocker.AsyncMock(
            side_effect=[
                f"{SCHEDULED_PATH}/batch_1.jpg",
                f"{SCHEDULED_PATH}/batch_2.mp4",
            ]
        ),
    )
    invalidate = mocker.patch(
        "telegram_auto_poster.web.app._invalidate_posts_summary_cache",
        new=mocker.AsyncMock(),
    )
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )

    resp = auth_client.post("/api/batch/schedule-all", json={})
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "scheduled_count": 2}
    assert sched_at.await_args_list[0].args == (
        f"{PHOTOS_PATH}/batch_1.jpg",
        int(slot_1.timestamp()),
    )
    assert sched_at.await_args_list[1].args == (
        f"{VIDEOS_PATH}/batch_2.mp4",
        int(slot_2.timestamp()),
    )
    invalidate.assert_awaited_once()
    record_event.assert_awaited_once()
    assert record_event.await_args.args[0] == "batch_schedule_all"


def test_upload_media_photo_and_video_routes(
    mocker, auth_client: TestClient, tmp_path: Path
):
    add_wm_img = mocker.patch(
        "telegram_auto_poster.web.app.add_watermark_to_image",
        new=mocker.AsyncMock(),
    )
    add_wm_vid = mocker.patch(
        "telegram_auto_poster.web.app.add_watermark_to_video",
        new=mocker.AsyncMock(),
    )
    poster_file = tmp_path / "poster.webp"
    poster_file.write_bytes(b"WEBP")
    gen_poster = mocker.patch(
        "telegram_auto_poster.web.app.generate_video_poster",
        new=mocker.AsyncMock(return_value=str(poster_file)),
    )
    upload_mock = mocker.patch(
        "telegram_auto_poster.web.app.storage.upload_file",
        new=mocker.AsyncMock(return_value=True),
    )
    store_meta = mocker.patch(
        "telegram_auto_poster.web.app.storage.store_submission_metadata",
        new=mocker.AsyncMock(),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.storage.get_submission_metadata",
        new=mocker.AsyncMock(return_value={"source": "web_upload"}),
    )
    ok_post = mocker.patch(
        "telegram_auto_poster.web.app._ok_post",
        new=mocker.AsyncMock(return_value=f"{PHOTOS_PATH}/batch_uploaded.png"),
    )
    sched_post = mocker.patch(
        "telegram_auto_poster.web.app._schedule_post",
        new=mocker.AsyncMock(return_value=f"{SCHEDULED_PATH}/uploaded.mp4"),
    )
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )

    # 1. Watermarked image to posts
    resp_img = auth_client.post(
        "/api/upload",
        files={"file": ("meme.png", _make_png_bytes(), "image/png")},
        data={
            "destination": "posts",
            "caption": "Fresh meme",
            "apply_watermark": "true",
        },
    )
    assert resp_img.status_code == 200
    body_img = resp_img.json()
    assert body_img["status"] == "ok"
    assert body_img["kind"] == "image"
    assert body_img["destination"] == "posts"
    assert body_img["path"].startswith(f"{PHOTOS_PATH}/processed_upload_")
    add_wm_img.assert_awaited_once()
    store_meta.assert_awaited()
    assert store_meta.await_args.kwargs["source"] == "web_upload"
    assert store_meta.await_args.kwargs["caption"] == "Fresh meme"

    # 2. Unwatermarked image to batch
    resp_batch = auth_client.post(
        "/api/upload",
        files={"file": ("raw.png", _make_png_bytes(), "image/png")},
        data={"destination": "batch", "caption": "", "apply_watermark": "false"},
    )
    assert resp_batch.status_code == 200
    assert resp_batch.json()["path"] == f"{PHOTOS_PATH}/batch_uploaded.png"
    ok_post.assert_awaited_once()

    # 3. Watermarked video to schedule (generates .webp poster)
    resp_vid = auth_client.post(
        "/api/upload",
        files={"file": ("clip.mp4", b"FAKE_MP4_DATA", "video/mp4")},
        data={"destination": "schedule", "caption": "Vid", "apply_watermark": "true"},
    )
    assert resp_vid.status_code == 200
    assert resp_vid.json() == {
        "status": "ok",
        "path": f"{SCHEDULED_PATH}/uploaded.mp4",
        "kind": "video",
        "destination": "schedule",
    }
    add_wm_vid.assert_awaited_once()
    gen_poster.assert_awaited_once()
    assert any(
        call.args[2].startswith("posters/processed_upload_")
        for call in upload_mock.await_args_list
    )
    sched_post.assert_awaited_once()
    assert record_event.await_count == 3

    # 4. Reject invalid extension / destination / empty file
    bad_ext = auth_client.post(
        "/api/upload",
        files={"file": ("notes.txt", b"hello", "text/plain")},
        data={"destination": "posts"},
    )
    assert bad_ext.status_code == 400

    bad_dest = auth_client.post(
        "/api/upload",
        files={"file": ("meme.png", _make_png_bytes(), "image/png")},
        data={"destination": "trash"},
    )
    assert bad_dest.status_code == 400

    empty_file = auth_client.post(
        "/api/upload",
        files={"file": ("meme.png", b"", "image/png")},
        data={"destination": "posts"},
    )
    assert empty_file.status_code == 400


def test_watermark_upload_and_asset_preview(
    mocker, auth_client: TestClient, tmp_path: Path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    config_path.write_text(
        "[Telegram]\napi_id = 1\napi_hash = hash\nusername = u\ntarget_channels = @t\n"
        "[Bot]\nbot_token = 123:ABC\nbot_username = bot\nbot_chat_id = 1\nadmin_ids = 1\n"
        "[Web]\nsession_secret = super_secret_session_key_1234567890\n"
        "[Chats]\nselected_chats = @src\nluba_chat = @luba\n"
        "[WatermarkImage]\npath = missing_wm.png\n"
        "[WatermarkVideo]\npath = missing_wm.png\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    wm_dir = tmp_path / "watermarks"
    monkeypatch.setattr(web_app_module, "WATERMARKS_DIR", wm_dir)

    # Missing asset -> 404
    assert (
        auth_client.get("/api/settings/watermark/asset?kind=image").status_code == 404
    )
    assert (
        auth_client.get("/api/settings/watermark/asset?kind=other").status_code == 400
    )

    # Invalid image bytes -> 400
    bad_img = auth_client.post(
        "/api/settings/watermark",
        files={"file": ("wm.png", b"not-an-image", "image/png")},
        data={"target": "both"},
    )
    assert bad_img.status_code == 400

    # Valid upload -> saves PNG, updates config.ini, serves preview asset
    record_event = mocker.patch(
        "telegram_auto_poster.web.app._record_event",
        new=mocker.AsyncMock(),
    )
    ok_resp = auth_client.post(
        "/api/settings/watermark",
        files={"file": ("wm.png", _make_png_bytes(), "image/png")},
        data={"target": "both"},
    )
    assert ok_resp.status_code == 200
    body = ok_resp.json()
    assert body["status"] == "ok"
    assert body["target"] == "both"
    saved_file = wm_dir / "wm_both.png"
    assert saved_file.is_file()

    ini_text = config_path.read_text(encoding="utf-8")
    assert "[WatermarkImage]" in ini_text
    assert "[WatermarkVideo]" in ini_text
    assert "wm_both.png" in ini_text

    asset_resp = auth_client.get("/api/settings/watermark/asset?kind=image")
    assert asset_resp.status_code == 200
    assert asset_resp.headers["content-type"].startswith("image/png")
    record_event.assert_awaited_once()
    assert record_event.await_args.args[0] == "settings_upload_watermark"


def test_expanded_config_patch_and_stats_filtered_ads(
    mocker, auth_client: TestClient, tmp_path: Path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    config_path.write_text(
        "[Telegram]\napi_id = 1\napi_hash = hash\nusername = u\ntarget_channels = @t\n"
        "[Bot]\nbot_token = 123:ABC\nbot_username = bot\nbot_chat_id = 1\nadmin_ids = 1\n"
        "[Web]\nsession_secret = super_secret_session_key_1234567890\n"
        "[Chats]\nselected_chats = @src\nluba_chat = @luba\n"
        "[WatermarkImage]\npath = missing_wm.png\n"
        "[WatermarkVideo]\npath = missing_wm.png\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    # Invalid regex rejected with 422
    bad_regex = auth_client.patch(
        "/api/settings/config",
        json={"filter": {"stop_regex": "[unclosed"}},
    )
    assert bad_regex.status_code == 422

    # Valid Wave 2 sections patch INI
    patch_resp = auth_client.patch(
        "/api/settings/config",
        json={
            "filter": {
                "enabled": True,
                "stop_words": ["casino", "betting"],
                "stop_regex": r"erid\s*[:=]",
                "skip_links": True,
                "skip_buttons": True,
                "skip_erid": True,
            },
            "deduplication": {"enabled": True, "hamming_threshold": 6},
            "backlog": {"auto_trash_days": 14},
            "schedule": {
                "interval_minutes": 45,
                "jitter_minutes": 10,
                "low_queue_threshold": 5,
                "low_queue_alert_enabled": False,
            },
        },
    )
    assert patch_resp.status_code == 200
    ini_text = config_path.read_text(encoding="utf-8")
    assert "[Filter]" in ini_text
    assert "stop_words = casino, betting" in ini_text
    assert "[Deduplication]" in ini_text
    assert "hamming_threshold = 6" in ini_text
    assert "[Backlog]" in ini_text
    assert "auto_trash_days = 14" in ini_text
    assert "interval_minutes = 45" in ini_text
    assert "low_queue_alert_enabled = false" in ini_text

    # Stats includes filtered_ads
    daily_stub = {
        "media_received": 10,
        "photos_approved": 2,
        "videos_approved": 1,
        "photos_rejected": 1,
        "videos_rejected": 0,
        "processing_errors": 0,
        "storage_errors": 0,
        "telegram_errors": 0,
        "filtered_ads": 4,
    }
    total_stub = {
        "processing_errors": 0,
        "storage_errors": 0,
        "telegram_errors": 0,
        "filtered_ads": 12,
    }
    mocker.patch.object(
        web_app_module.stats,
        "get_daily_stats",
        new=mocker.AsyncMock(return_value=daily_stub),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_total_stats",
        new=mocker.AsyncMock(return_value=total_stub),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_performance_metrics",
        new=mocker.AsyncMock(return_value={}),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_busiest_hour",
        new=mocker.AsyncMock(return_value=(None, 0)),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_source_acceptance",
        new=mocker.AsyncMock(return_value=[]),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_processing_histogram",
        new=mocker.AsyncMock(return_value={}),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_daily_post_counts",
        new=mocker.AsyncMock(return_value=[]),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_activity_series",
        new=mocker.AsyncMock(return_value=[]),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_hourly_activity",
        new=mocker.AsyncMock(return_value=[]),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_schedule_health",
        new=mocker.AsyncMock(return_value={}),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_schedule_delay_distribution",
        new=mocker.AsyncMock(return_value=[]),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_approval_rate_24h",
        new=mocker.AsyncMock(return_value=75.0),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_approval_rate_total",
        new=mocker.AsyncMock(return_value=80.0),
    )
    mocker.patch.object(
        web_app_module.stats,
        "get_success_rate_24h",
        new=mocker.AsyncMock(return_value=100.0),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_batch_count",
        new=mocker.AsyncMock(return_value=0),
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_scheduled_posts_count", return_value=0
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_cached_channel_analytics",
        new=mocker.AsyncMock(return_value=None),
    )

    stats_resp = auth_client.get("/api/stats")
    assert stats_resp.status_code == 200
    assert stats_resp.json()["filtered_ads"] == 4


def test_wave2_endpoints_require_auth_and_csrf(auth_client: TestClient):
    with TestClient(app) as anon:
        assert anon.get("/api/queue/pause").status_code == 401
        assert anon.get("/api/settings/watermark/asset").status_code == 401
        assert anon.post("/api/queue/pause", json={"paused": True}).status_code == 401
        assert (
            anon.post(
                "/api/queue/reorder", json={"paths": ["scheduled/a.jpg"]}
            ).status_code
            == 401
        )
        assert anon.post("/api/batch/schedule-all", json={}).status_code == 401
        assert (
            anon.post(
                "/api/posts/purge-stale", json={"older_than_days": 30}
            ).status_code
            == 401
        )
        assert (
            anon.get("/media/posters/a.webp", follow_redirects=False).status_code == 303
        )

    for endpoint, payload in (
        ("/api/queue/pause", {"paused": True}),
        ("/api/queue/reorder", {"paths": ["scheduled/a.jpg"]}),
        ("/api/batch/schedule-all", {}),
        ("/api/posts/purge-stale", {"older_than_days": 30}),
    ):
        resp = auth_client.post(
            endpoint,
            json=payload,
            headers={"Sec-Fetch-Site": "cross-site"},
        )
        assert resp.status_code == 403
