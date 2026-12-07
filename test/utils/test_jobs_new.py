"""Unit tests for the deduplication, poster generation, and stale-purge jobs."""

from __future__ import annotations

import datetime
from types import SimpleNamespace

import pytest
from telegram_auto_poster.config import BUCKET_MAIN
from telegram_auto_poster.utils.jobs import (
    _run_deduplicate_pending_media,
    _run_generate_video_posters,
    _run_purge_stale_pending_media,
    job_manager,
)


class _FakeJobContext:
    def __init__(self) -> None:
        self.stats: dict[str, int | float | str] = {}
        self.status_detail: str | None = None
        self.pause_checks = 0

    async def replace_stats(self, stats: dict[str, int | float | str]) -> None:
        self.stats = dict(stats)

    async def increment(self, key: str, amount: int = 1) -> None:
        self.stats[key] = int(self.stats.get(key, 0)) + amount

    async def set_stat(self, key: str, value: int | float | str) -> None:
        self.stats[key] = value

    async def set_status_detail(self, detail: str | None) -> None:
        self.status_detail = detail

    async def wait_if_paused(self) -> None:
        self.pause_checks += 1


def test_new_jobs_are_registered_in_job_manager() -> None:
    assert "deduplicate_pending_media" in job_manager._definitions
    assert "generate_video_posters" in job_manager._definitions
    assert "purge_stale_pending_media" in job_manager._definitions


@pytest.mark.asyncio
async def test_deduplicate_pending_media_trashes_approved_and_pending_near_dups(
    mocker,
) -> None:
    context = _FakeJobContext()
    mocker.patch(
        "telegram_auto_poster.utils.jobs.storage.list_files",
        new=mocker.AsyncMock(
            return_value=[
                "photos/batch_skip.jpg",
                "scheduled/skip.jpg",
                "photos/pending_corpus_dup.jpg",
                "photos/pending_unique.jpg",
                "photos/pending_peer_dup.jpg",
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.utils.jobs.storage.get_submission_metadata",
        new=mocker.AsyncMock(
            side_effect=[
                {"hash": "0000000000000001"},  # matches approved corpus
                {},  # needs download + compute -> unique
                {"hash": "fffffffffffffffc"},  # near-dup of pending_unique (dist=2)
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.utils.jobs.download_from_minio",
        new=mocker.AsyncMock(return_value=("/tmp/pending_unique.jpg", "image/jpeg")),
    )
    mocker.patch(
        "telegram_auto_poster.utils.jobs.calculate_image_hash",
        return_value="ffffffffffffffff",
    )
    update_meta = mocker.patch(
        "telegram_auto_poster.utils.jobs.storage.update_submission_metadata",
        new=mocker.AsyncMock(),
    )
    cleanup = mocker.patch("telegram_auto_poster.utils.jobs.cleanup_temp_file")
    mocker.patch(
        "telegram_auto_poster.utils.jobs.is_duplicate_hash",
        side_effect=[True, False, False],
    )
    move_trash = mocker.patch(
        "telegram_auto_poster.utils.jobs.move_to_trash",
        new=mocker.AsyncMock(),
    )

    await _run_deduplicate_pending_media(context)

    assert context.stats["pending_total"] == 3
    assert context.stats["items_checked"] == 3
    assert context.stats["duplicates_found"] == 2
    assert context.stats["trashed"] == 2
    assert context.stats["kept_unique"] == 1
    assert context.stats["failed"] == 0
    assert context.pause_checks == 3

    update_meta.assert_awaited_once_with(
        "photos/pending_unique.jpg", hash="ffffffffffffffff"
    )
    cleanup.assert_called_once_with("/tmp/pending_unique.jpg")
    assert [call.args[0] for call in move_trash.await_args_list] == [
        "photos/pending_corpus_dup.jpg",
        "photos/pending_peer_dup.jpg",
    ]


@pytest.mark.asyncio
async def test_generate_video_posters_creates_missing_posters(mocker) -> None:
    context = _FakeJobContext()
    mocker.patch(
        "telegram_auto_poster.utils.jobs.storage.list_files",
        new=mocker.AsyncMock(
            return_value=[
                "videos/existing.mp4",
                "posters/existing.webp",
                "videos/missing.mp4",
                "scheduled/clip.mov",
                "trash/videos/ignored.mp4",
                "photos/ignored.jpg",
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.utils.jobs.download_from_minio",
        new=mocker.AsyncMock(
            side_effect=[
                ("/tmp/missing.mp4", "video/mp4"),
                ("/tmp/clip.mov", "video/quicktime"),
            ]
        ),
    )
    gen_poster = mocker.patch(
        "telegram_auto_poster.utils.jobs.generate_video_poster",
        new=mocker.AsyncMock(side_effect=["/tmp/p1.webp", None]),
    )
    upload = mocker.patch(
        "telegram_auto_poster.utils.jobs.storage.upload_file",
        new=mocker.AsyncMock(return_value=True),
    )
    cleanup = mocker.patch("telegram_auto_poster.utils.jobs.cleanup_temp_file")

    await _run_generate_video_posters(context)

    assert context.stats["videos_total"] == 3
    assert context.stats["videos_missing_poster"] == 2
    assert context.stats["videos_skipped"] == 1
    assert context.stats["videos_checked"] == 2
    assert context.stats["posters_generated"] == 1
    assert context.stats["failed"] == 1
    assert gen_poster.await_count == 2
    upload.assert_awaited_once_with("/tmp/p1.webp", BUCKET_MAIN, "posters/missing.webp")
    assert cleanup.call_count == 4


@pytest.mark.asyncio
async def test_purge_stale_pending_media_moves_only_old_pending_items(mocker) -> None:
    context = _FakeJobContext()
    now = datetime.datetime(2026, 6, 1, 12, 0, tzinfo=datetime.timezone.utc)
    old_ts = (now - datetime.timedelta(days=45)).isoformat()
    fresh_ts = (now - datetime.timedelta(days=5)).isoformat()
    stat_old_dt = now - datetime.timedelta(days=35)

    mocker.patch("telegram_auto_poster.utils.jobs.now_utc", return_value=now)
    mocker.patch("telegram_auto_poster.utils.jobs.CONFIG.backlog.auto_trash_days", 30)
    mocker.patch(
        "telegram_auto_poster.utils.jobs.storage.list_files",
        new=mocker.AsyncMock(
            return_value=[
                "photos/batch_old.jpg",
                "photos/old_meta.jpg",
                "videos/fresh_meta.mp4",
                "photos/old_stat.jpg",
                "photos/unknown_age.jpg",
            ]
        ),
    )
    mocker.patch(
        "telegram_auto_poster.utils.jobs.storage.get_submission_metadata",
        new=mocker.AsyncMock(
            side_effect=[
                {"timestamp": old_ts},
                {"timestamp": fresh_ts},
                None,
                None,
            ]
        ),
    )
    mocker.patch.object(
        __import__(
            "telegram_auto_poster.utils.jobs", fromlist=["storage"]
        ).storage.client,
        "stat_object",
        new=mocker.AsyncMock(
            side_effect=[
                SimpleNamespace(last_modified=stat_old_dt),
                SimpleNamespace(last_modified=None),
            ]
        ),
    )
    move_trash = mocker.patch(
        "telegram_auto_poster.utils.jobs.move_to_trash",
        new=mocker.AsyncMock(),
    )

    await _run_purge_stale_pending_media(context)

    assert context.stats["pending_total"] == 4
    assert context.stats["items_checked"] == 4
    assert context.stats["stale_found"] == 2
    assert context.stats["trashed"] == 2
    assert context.stats["kept_fresh"] == 1
    assert context.stats["missing_timestamp"] == 1
    assert context.stats["failed"] == 0
    assert [call.args[0] for call in move_trash.await_args_list] == [
        "photos/old_meta.jpg",
        "photos/old_stat.jpg",
    ]
