"""Unit tests for lightweight WebP video poster generation."""

from __future__ import annotations

import shutil
import subprocess

import pytest
from PIL import Image
from pytest_mock import MockerFixture
from telegram_auto_poster.media.video import (
    POSTER_FFMPEG_TIMEOUT_SECONDS,
    generate_video_poster,
    video_poster_object_name,
)


def test_video_poster_object_name() -> None:
    assert video_poster_object_name("videos/foo.mp4") == "posters/foo.webp"
    assert video_poster_object_name("scheduled/bar.mov") == "posters/bar.webp"
    assert video_poster_object_name("trash/videos/baz.webm") == "posters/baz.webp"
    assert video_poster_object_name("clip.mp4") == "posters/clip.webp"

    with pytest.raises(ValueError):
        video_poster_object_name("")


@pytest.mark.asyncio
async def test_generate_video_poster_real_ffmpeg_short_video_fallback(tmp_path) -> None:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        pytest.skip("ffmpeg not installed")

    video_path = tmp_path / "short.mp4"
    result = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=red:s=800x400:d=0.1",
            "-pix_fmt",
            "yuv420p",
            str(video_path),
        ],
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0

    poster_path = tmp_path / "out" / "short.webp"
    generated = await generate_video_poster(
        str(video_path), str(poster_path), max_width=400, quality=70
    )
    assert generated == str(poster_path)
    assert poster_path.exists()
    assert poster_path.stat().st_size > 0
    with Image.open(poster_path) as img:
        assert img.format == "WEBP"
        assert img.size == (400, 200)


@pytest.mark.asyncio
async def test_generate_video_poster_falls_back_from_0_5s_to_0s(
    mocker: MockerFixture, tmp_path
) -> None:
    output_path = tmp_path / "poster.webp"
    calls: list[list[str]] = []

    async def fake_run(cmd: list[str], *, timeout: float, tool_name: str):
        calls.append(cmd)
        assert timeout == POSTER_FFMPEG_TIMEOUT_SECONDS
        assert tool_name == "ffmpeg"
        if len(calls) == 1:
            return 1, b"", b"past EOF"
        output_path.write_bytes(b"RIFF....WEBP")
        return 0, b"", b""

    mocker.patch(
        "telegram_auto_poster.media.video._run_subprocess", side_effect=fake_run
    )

    result = await generate_video_poster(
        "in.mp4", str(output_path), max_width=720, quality=75
    )
    assert result == str(output_path)
    assert len(calls) == 2
    assert calls[0][calls[0].index("-ss") + 1] == "0.5"
    assert calls[1][calls[1].index("-ss") + 1] == "0"
    assert "scale='min(iw,720)':-2" in calls[0]


@pytest.mark.asyncio
async def test_generate_video_poster_returns_none_on_error_or_timeout(
    mocker: MockerFixture, tmp_path
) -> None:
    output_path = tmp_path / "fail.webp"
    mocker.patch(
        "telegram_auto_poster.media.video._run_subprocess",
        side_effect=RuntimeError("ffmpeg timed out after 20.0s"),
    )

    assert await generate_video_poster("bad.mp4", str(output_path)) is None
    assert await generate_video_poster("", str(output_path)) is None
