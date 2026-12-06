from __future__ import annotations

import datetime

import pytest
from telegram_auto_poster.config import BUCKET_MAIN
from telegram_auto_poster.utils import trash


@pytest.mark.asyncio
async def test_move_to_trash_uses_move_file_and_records_expiry(mocker):
    move_file = mocker.patch.object(
        trash.storage, "move_file", new=mocker.AsyncMock(return_value=True)
    )
    update_meta = mocker.patch.object(
        trash.storage, "update_submission_metadata", new=mocker.AsyncMock()
    )
    add_post = mocker.patch(
        "telegram_auto_poster.utils.trash.add_trashed_post", new=mocker.AsyncMock()
    )

    trash_path, trashed_at, expires_at = await trash.move_to_trash("photos/meme.jpg")

    assert trash_path == "trash/photos/meme.jpg"
    assert expires_at > trashed_at
    move_file.assert_awaited_once_with(
        "photos/meme.jpg", "trash/photos/meme.jpg", BUCKET_MAIN
    )
    update_meta.assert_awaited_once()
    add_post.assert_awaited_once_with(
        "trash/photos/meme.jpg", int(expires_at.timestamp())
    )


@pytest.mark.asyncio
async def test_move_to_trash_raises_when_move_file_fails(mocker):
    mocker.patch.object(
        trash.storage, "move_file", new=mocker.AsyncMock(return_value=False)
    )
    add_post = mocker.patch(
        "telegram_auto_poster.utils.trash.add_trashed_post", new=mocker.AsyncMock()
    )

    with pytest.raises(RuntimeError, match="Failed to move"):
        await trash.move_to_trash("photos/meme.jpg")

    add_post.assert_not_awaited()


@pytest.mark.asyncio
async def test_move_to_trash_is_idempotent_for_already_trashed_path(mocker):
    trashed = datetime.datetime(2026, 3, 1, 10, 0, tzinfo=datetime.UTC)
    expires = datetime.datetime(2026, 3, 2, 10, 0, tzinfo=datetime.UTC)
    move_file = mocker.patch.object(
        trash.storage, "move_file", new=mocker.AsyncMock(return_value=True)
    )
    mocker.patch.object(
        trash.storage, "file_exists", new=mocker.AsyncMock(return_value=True)
    )
    mocker.patch.object(
        trash.storage,
        "get_submission_metadata",
        new=mocker.AsyncMock(
            return_value={
                "trashed_at": trashed.isoformat(),
                "trash_expires_at": expires.isoformat(),
            }
        ),
    )
    add_post = mocker.patch(
        "telegram_auto_poster.utils.trash.add_trashed_post", new=mocker.AsyncMock()
    )

    trash_path, got_trashed, got_expires = await trash.move_to_trash(
        "trash/photos/meme.jpg"
    )

    assert trash_path == "trash/photos/meme.jpg"
    assert got_trashed == trashed
    assert got_expires == expires
    move_file.assert_not_awaited()
    add_post.assert_awaited_once_with("trash/photos/meme.jpg", int(expires.timestamp()))


@pytest.mark.asyncio
async def test_restore_from_trash_uses_move_file_and_checks_result(mocker):
    move_file = mocker.patch.object(
        trash.storage, "move_file", new=mocker.AsyncMock(return_value=True)
    )
    remove_post = mocker.patch(
        "telegram_auto_poster.utils.trash.remove_trashed_post", new=mocker.AsyncMock()
    )
    update_meta = mocker.patch.object(
        trash.storage, "update_submission_metadata", new=mocker.AsyncMock()
    )

    restored = await trash.restore_from_trash("trash/photos/meme.jpg")

    assert restored == "photos/meme.jpg"
    move_file.assert_awaited_once_with(
        "trash/photos/meme.jpg", "photos/meme.jpg", BUCKET_MAIN
    )
    remove_post.assert_awaited_once_with("trash/photos/meme.jpg")
    update_meta.assert_awaited_once_with(
        "photos/meme.jpg", trashed_at=None, trash_expires_at=None
    )

    move_file.return_value = False
    with pytest.raises(RuntimeError, match="Failed to restore"):
        await trash.restore_from_trash("trash/photos/meme.jpg")


@pytest.mark.asyncio
async def test_purge_expired_trash_removes_registry_only_after_confirmed_delete(mocker):
    mocker.patch(
        "telegram_auto_poster.utils.trash.get_expired_trashed_posts",
        new=mocker.AsyncMock(
            return_value=["trash/photos/ok.jpg", "trash/videos/fail.mp4"]
        ),
    )
    mocker.patch.object(
        trash.storage,
        "delete_file",
        new=mocker.AsyncMock(side_effect=[True, False]),
    )
    remove_post = mocker.patch(
        "telegram_auto_poster.utils.trash.remove_trashed_post", new=mocker.AsyncMock()
    )

    removed = await trash.purge_expired_trash()

    assert removed == ["trash/photos/ok.jpg"]
    remove_post.assert_awaited_once_with("trash/photos/ok.jpg")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad_path",
    [
        "",
        "/trash/photos/a.jpg",
        "trash/photos/../secret.jpg",
        "scheduled/a.jpg",
        "downloads/a.jpg",
        "photos/",
        "trash/photos/",
        r"trash\photos\a.jpg",
    ],
)
async def test_delete_from_trash_rejects_invalid_paths(bad_path):
    with pytest.raises(ValueError):
        await trash.delete_from_trash(bad_path)


@pytest.mark.asyncio
async def test_delete_from_trash_checks_delete_result(mocker):
    delete_file = mocker.patch.object(
        trash.storage, "delete_file", new=mocker.AsyncMock(return_value=False)
    )
    remove_post = mocker.patch(
        "telegram_auto_poster.utils.trash.remove_trashed_post", new=mocker.AsyncMock()
    )

    with pytest.raises(RuntimeError, match="Failed to delete"):
        await trash.delete_from_trash("trash/photos/a.jpg")
    remove_post.assert_not_awaited()

    delete_file.return_value = True
    await trash.delete_from_trash("trash/photos/a.jpg")
    remove_post.assert_awaited_once_with("trash/photos/a.jpg")
