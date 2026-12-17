import asyncio
import json
import os
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor

import piexif
import pytest
from PIL import Image
from pytest_mock import MockerFixture
from telegram_auto_poster.media import photo as photo_mod
from telegram_auto_poster.media import video as video_mod
from telegram_auto_poster.media.photo import (
    _apply_watermark_sync,
    add_watermark_to_image,
    clear_watermark_cache,
)
from telegram_auto_poster.media.video import (
    _probe_video_info,
    _probe_video_size,
    add_watermark_to_video,
)
from telegram_auto_poster.utils.general import MinioError


@pytest.fixture
def sample_image(tmp_path):
    """Fixture to create a sample RGB image file."""
    path = tmp_path / "sample.jpg"
    with Image.new("RGB", (200, 200), color="blue") as img:
        img.save(path)
    return str(path)


@pytest.fixture
def sample_video(tmp_path):
    """Fixture to create a tiny real MP4 video when ffmpeg is installed, or a dummy file."""
    path = tmp_path / "sample.mp4"
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        result = subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=64x48:d=0.1",
                "-pix_fmt",
                "yuv420p",
                str(path),
            ],
            capture_output=True,
            check=False,
        )
        if result.returncode == 0 and path.exists():
            return str(path)
    path.write_bytes(os.urandom(1024))
    return str(path)


@pytest.mark.asyncio
async def test_add_watermark_to_image(mocker, sample_image):
    """Test that a watermark is added and the image is uploaded."""
    _ = mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value={
            "user_id": 123,
            "chat_id": 456,
            "message_id": 789,
        },
    )
    mock_upload = mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=True,
    )
    mock_piexif_dump = mocker.patch("piexif.dump", return_value=b"")

    await add_watermark_to_image(sample_image, "output.jpg", media_hash="some_hash")

    from telegram_auto_poster.config import BUCKET_MAIN, CONFIG, PHOTOS_PATH

    mock_upload.assert_awaited_once()
    call_args = mock_upload.await_args.args
    assert call_args[1] == BUCKET_MAIN
    assert call_args[2] == f"{PHOTOS_PATH}/output.jpg"
    call_kwargs = mock_upload.await_args.kwargs
    assert call_kwargs["user_id"] == 123
    assert call_kwargs["chat_id"] == 456
    assert call_kwargs["message_id"] == 789
    assert call_kwargs["media_hash"] == "some_hash"

    mock_piexif_dump.assert_called_once()
    exif_data = mock_piexif_dump.call_args[0][0]
    attribution = CONFIG.branding.attribution
    if attribution:
        expected_bytes = attribution.encode("utf-8")
        assert exif_data["0th"][270] == expected_bytes  # ImageDescription
        assert exif_data["0th"][315] == expected_bytes  # Artist
        assert exif_data["0th"][33432] == expected_bytes  # Copyright


def test_apply_watermark_rgba_wide_banner_unicode_exif_and_transparency(tmp_path):
    """Verify RGBA input, wide banner bounds, Cyrillic EXIF, and transparent PNG alpha."""
    input_path = tmp_path / "wide_rgba.png"
    output_path = tmp_path / "out.jpg"
    watermark_path = tmp_path / "wm_transparent.png"

    # Wide banner RGBA image (height << width * size_ratio)
    with Image.new("RGBA", (400, 20), color=(20, 40, 60, 128)) as img:
        img.save(input_path)

    # Transparent PNG watermark: left half fully transparent, right half opaque red
    with Image.new("RGBA", (40, 20), color=(0, 0, 0, 0)) as wm:
        for x in range(20, 40):
            for y in range(20):
                wm.putpixel((x, y), (255, 0, 0, 255))
        wm.save(watermark_path)

    _apply_watermark_sync(
        str(input_path),
        str(output_path),
        watermark_path,
        size_ratio=0.5,
        opacity=128,
        attribution="Привет 🎉 @memes",
    )

    assert output_path.exists()
    with Image.open(output_path) as result:
        assert result.format == "JPEG"
        assert result.mode == "RGB"
        assert result.size == (400, 20)
        exif_loaded = piexif.load(result.info["exif"])
        assert exif_loaded["0th"][piexif.ImageIFD.Artist] == "Привет 🎉 @memes".encode(
            "utf-8"
        )


def test_apply_watermark_respects_exif_orientation(tmp_path):
    """Verify portrait photo with EXIF Orientation=6 is transposed before saving."""
    input_path = tmp_path / "rotated.jpg"
    output_path = tmp_path / "out.jpg"
    watermark_path = tmp_path / "wm.png"

    exif_bytes = piexif.dump({"0th": {piexif.ImageIFD.Orientation: 6}})
    with Image.new("RGB", (200, 100), color="green") as img:
        img.save(input_path, format="JPEG", exif=exif_bytes)
    with Image.new("RGBA", (20, 20), color=(255, 255, 255, 255)) as wm:
        wm.save(watermark_path)

    _apply_watermark_sync(
        str(input_path),
        str(output_path),
        watermark_path,
        size_ratio=0.1,
        opacity=40,
        attribution="test",
    )

    with Image.open(output_path) as result:
        assert result.size == (100, 200)


@pytest.mark.asyncio
async def test_add_watermark_to_image_upload_failure(mocker, sample_image):
    """Ensure an error is raised if upload to MinIO fails."""
    mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value=None,
    )
    mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=False,
    )
    mocker.patch("piexif.dump", return_value=b"")

    with pytest.raises(MinioError):
        await add_watermark_to_image(sample_image, "output.jpg")


@pytest.mark.asyncio
async def test_probe_video_size(mocker: MockerFixture, sample_video):
    """Test video dimension probing both with real ffprobe (if available) and mocked output."""
    if shutil.which("ffprobe") and shutil.which("ffmpeg"):
        width, height = await _probe_video_size(sample_video)
        assert (width, height) == (64, 48)
        return

    payload = json.dumps({"streams": [{"width": 640, "height": 360}]}).encode("utf-8")
    mock_proc = mocker.AsyncMock()
    mock_proc.communicate = mocker.AsyncMock(return_value=(payload, b""))
    mock_proc.returncode = 0
    mocker.patch("asyncio.create_subprocess_exec", return_value=mock_proc)

    width, height = await _probe_video_size(sample_video)
    assert (width, height) == (640, 360)


@pytest.mark.asyncio
async def test_probe_video_size_handles_rotation_and_errors(mocker: MockerFixture):
    """Verify rotation swapping, non-zero exit code, empty streams, and timeouts."""
    rotated_payload = json.dumps(
        {
            "streams": [
                {
                    "width": 1920,
                    "height": 1080,
                    "side_data_list": [{"rotation": -90}],
                }
            ]
        }
    ).encode("utf-8")
    mock_proc = mocker.AsyncMock()
    mock_proc.communicate = mocker.AsyncMock(return_value=(rotated_payload, b""))
    mock_proc.returncode = 0
    mocker.patch("asyncio.create_subprocess_exec", return_value=mock_proc)

    assert await _probe_video_size("rotated.mp4") == (1080, 1920)

    # Non-zero exit status
    err_proc = mocker.AsyncMock()
    err_proc.communicate = mocker.AsyncMock(return_value=(b"{}", b"invalid moov"))
    err_proc.returncode = 1
    mocker.patch("asyncio.create_subprocess_exec", return_value=err_proc)
    with pytest.raises(RuntimeError, match="ffprobe failed"):
        await _probe_video_size("bad.mp4")

    # Empty streams
    empty_proc = mocker.AsyncMock()
    empty_proc.communicate = mocker.AsyncMock(return_value=(b'{"streams": []}', b""))
    empty_proc.returncode = 0
    mocker.patch("asyncio.create_subprocess_exec", return_value=empty_proc)
    with pytest.raises(RuntimeError, match="no video streams"):
        await _probe_video_size("empty.mp4")

    # Timeout kills subprocess cleanly
    slow_proc = mocker.MagicMock()
    slow_proc.returncode = None
    slow_proc.kill = mocker.MagicMock()
    slow_proc.wait = mocker.AsyncMock(return_value=-9)

    async def _hang():
        await asyncio.sleep(5)
        return b"", b""

    slow_proc.communicate = _hang
    mocker.patch("asyncio.create_subprocess_exec", return_value=slow_proc)
    with pytest.raises(RuntimeError, match="timed out"):
        await _probe_video_size("hang.mp4", timeout=0.01)
    slow_proc.kill.assert_called_once()
    slow_proc.wait.assert_awaited_once()


@pytest.mark.asyncio
async def test_add_watermark_to_video_ffmpeg_error(mocker: MockerFixture, sample_video):
    """Test that an error is raised if ffmpeg fails (including non-UTF-8 stderr)."""
    mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
    )
    mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
    )
    mocker.patch(
        "telegram_auto_poster.media.video._probe_video_size",
        return_value=(1920, 1080),
    )

    mock_ffmpeg = mocker.AsyncMock()
    mock_ffmpeg.communicate = mocker.AsyncMock(
        return_value=(b"", b"ffmpeg error \xff\xfe")
    )
    mock_ffmpeg.returncode = 1
    mocker.patch(
        "asyncio.create_subprocess_exec",
        return_value=mock_ffmpeg,
    )

    with pytest.raises(RuntimeError, match="ffmpeg error"):
        await add_watermark_to_video(sample_video, "output.mp4")


@pytest.mark.asyncio
async def test_add_watermark_to_video(mocker: MockerFixture, sample_video):
    """Test that a watermark is added with AAC audio + yuv420p and uploaded."""
    _ = mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value={
            "user_id": 123,
            "chat_id": 456,
            "message_id": 789,
        },
    )
    mock_upload = mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=True,
    )

    mocker.patch(
        "telegram_auto_poster.media.video._probe_video_size",
        return_value=(1920, 1080),
    )

    mock_ffmpeg = mocker.AsyncMock()
    mock_ffmpeg.communicate = mocker.AsyncMock(return_value=(b"", b""))
    mock_ffmpeg.returncode = 0
    exec_mock = mocker.patch(
        "asyncio.create_subprocess_exec",
        return_value=mock_ffmpeg,
    )

    await add_watermark_to_video(sample_video, "output.mp4", media_hash="some_hash")

    from telegram_auto_poster.config import BUCKET_MAIN, VIDEOS_PATH

    cmd = list(exec_mock.await_args.args)
    assert "-c:a" in cmd and cmd[cmd.index("-c:a") + 1] == "aac"
    assert "-pix_fmt" in cmd and cmd[cmd.index("-pix_fmt") + 1] == "yuv420p"

    mock_upload.assert_awaited_once()
    call_args = mock_upload.await_args.args
    assert call_args[1] == BUCKET_MAIN
    assert call_args[2] == f"{VIDEOS_PATH}/output.mp4"
    call_kwargs = mock_upload.await_args.kwargs
    assert call_kwargs["user_id"] == 123
    assert call_kwargs["chat_id"] == 456
    assert call_kwargs["message_id"] == 789
    assert call_kwargs["media_hash"] == "some_hash"


@pytest.mark.asyncio
async def test_add_watermark_to_tiny_video_avoids_mod_zero(
    mocker: MockerFixture, sample_video
):
    """Ensure tiny video dimensions never emit mod(..., 2*0) in overlay filter."""
    mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value=None,
    )
    mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=True,
    )
    mocker.patch(
        "telegram_auto_poster.media.video._probe_video_size",
        return_value=(1, 1),
    )
    mock_ffmpeg = mocker.AsyncMock()
    mock_ffmpeg.communicate = mocker.AsyncMock(return_value=(b"", b""))
    mock_ffmpeg.returncode = 0
    exec_mock = mocker.patch(
        "asyncio.create_subprocess_exec",
        return_value=mock_ffmpeg,
    )

    await add_watermark_to_video(sample_video, "tiny.mp4")

    cmd = list(exec_mock.await_args.args)
    filter_expr = cmd[cmd.index("-filter_complex") + 1]
    assert "2*0" not in filter_expr
    assert "overlay=x='0':y='0'" in filter_expr


@pytest.mark.asyncio
async def test_add_watermark_to_video_upload_failure(
    mocker: MockerFixture, sample_video
):
    """Ensure an error is raised if upload to MinIO fails."""
    _ = mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value=None,
    )
    mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=False,
    )
    mocker.patch(
        "telegram_auto_poster.media.video._probe_video_size",
        return_value=(1920, 1080),
    )
    mock_ffmpeg = mocker.AsyncMock()
    mock_ffmpeg.communicate = mocker.AsyncMock(return_value=(b"", b""))
    mock_ffmpeg.returncode = 0
    mocker.patch(
        "asyncio.create_subprocess_exec",
        return_value=mock_ffmpeg,
    )

    with pytest.raises(MinioError):
        await add_watermark_to_video(sample_video, "output.mp4")


@pytest.mark.asyncio
async def test_add_watermark_to_image_keep_output_and_cleanup_on_failure(
    mocker: MockerFixture, sample_image
):
    """keep_output=True returns local file on success and cleans up on upload failure."""
    mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value=None,
    )
    upload_mock = mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=True,
    )
    mocker.patch("piexif.dump", return_value=b"")

    kept_path = await add_watermark_to_image(sample_image, "kept.jpg", keep_output=True)
    assert isinstance(kept_path, str)
    assert os.path.isfile(kept_path)
    try:
        with Image.open(kept_path) as img:
            assert img.format == "JPEG"
    finally:
        if os.path.exists(kept_path):
            os.unlink(kept_path)

    # On failure, keep_output=True must still clean up its temporary file
    created_paths: list[str] = []
    orig_upload = upload_mock

    async def _fail_upload(file_path, *args, **kwargs):
        created_paths.append(file_path)
        return False

    orig_upload.side_effect = _fail_upload
    with pytest.raises(MinioError):
        await add_watermark_to_image(sample_image, "fail.jpg", keep_output=True)
    assert len(created_paths) == 1
    assert not os.path.exists(created_paths[0])


def test_watermark_overlay_cache_hits_invalidation_and_thread_safety(tmp_path):
    """Decoded and prepared watermark overlays are cached, invalidated on change, and thread-safe."""
    clear_watermark_cache()
    wm_path = tmp_path / "wm.png"
    with Image.new("RGBA", (40, 40), color=(255, 0, 0, 200)) as wm:
        wm.save(wm_path)

    inputs = []
    for idx in range(4):
        src = tmp_path / f"in_{idx}.jpg"
        with Image.new("RGB", (200, 200), color=(idx * 40, 50, 100)) as img:
            img.save(src)
        inputs.append((str(src), str(tmp_path / f"out_{idx}.jpg")))

    _apply_watermark_sync(inputs[0][0], inputs[0][1], wm_path, 0.2, 120, "attr")
    assert photo_mod._load_overlay_rgba.cache_info().misses == 1
    assert photo_mod._get_prepared_overlay.cache_info().misses == 1

    # Concurrent calls with same dimensions reuse cached overlay safely across threads
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = [
            pool.submit(_apply_watermark_sync, src, dst, wm_path, 0.2, 120, "attr")
            for src, dst in inputs[1:]
        ]
        for fut in futures:
            fut.result()

    assert photo_mod._load_overlay_rgba.cache_info().misses == 1
    assert photo_mod._get_prepared_overlay.cache_info().misses == 1
    assert photo_mod._get_prepared_overlay.cache_info().hits >= 3

    for _, dst in inputs:
        with Image.open(dst) as out_img:
            assert out_img.size == (200, 200)

    # Updating watermark file invalidates cache via stat (size/mtime)
    with Image.new("RGBA", (60, 30), color=(0, 255, 0, 180)) as wm2:
        wm2.save(wm_path)
    out_after = str(tmp_path / "out_after.jpg")
    _apply_watermark_sync(inputs[0][0], out_after, wm_path, 0.2, 120, "attr")
    assert photo_mod._load_overlay_rgba.cache_info().misses == 2
    assert photo_mod._get_prepared_overlay.cache_info().misses == 2


@pytest.mark.asyncio
async def test_probe_video_info_extracts_audio_codec_in_single_probe(
    mocker: MockerFixture,
):
    """Single ffprobe inspects both video dimensions/rotation and first audio codec."""
    payload = json.dumps(
        {
            "streams": [
                {"codec_type": "audio", "codec_name": "AAC"},
                {
                    "codec_type": "video",
                    "codec_name": "h264",
                    "width": 1280,
                    "height": 720,
                    "tags": {"rotate": "90"},
                },
            ]
        }
    ).encode("utf-8")
    mock_proc = mocker.AsyncMock()
    mock_proc.communicate = mocker.AsyncMock(return_value=(payload, b""))
    mock_proc.returncode = 0
    exec_mock = mocker.patch("asyncio.create_subprocess_exec", return_value=mock_proc)

    width, height, audio_codec = await _probe_video_info("clip.mp4")
    assert (width, height, audio_codec) == (720, 1280, "aac")
    exec_mock.assert_awaited_once()


@pytest.mark.asyncio
async def test_add_watermark_to_video_uses_faster_preset_and_aac_copy(
    mocker: MockerFixture, sample_video
):
    """Uses -preset faster -crf 22, copies AAC audio, falls back to aac for non-AAC, and supports keep_output."""
    mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value=None,
    )
    mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=True,
    )
    mocker.patch(
        "telegram_auto_poster.media.video._probe_video_info",
        new=mocker.AsyncMock(return_value=(1280, 720, "aac")),
    )

    mock_ffmpeg = mocker.AsyncMock()
    mock_ffmpeg.communicate = mocker.AsyncMock(return_value=(b"", b""))
    mock_ffmpeg.returncode = 0
    exec_mock = mocker.patch(
        "asyncio.create_subprocess_exec",
        return_value=mock_ffmpeg,
    )

    kept_path = await add_watermark_to_video(
        sample_video, "out_aac.mp4", keep_output=True
    )
    try:
        assert os.path.isfile(kept_path)
        cmd = list(exec_mock.await_args.args)
        assert cmd[cmd.index("-preset") + 1] == "faster"
        assert cmd[cmd.index("-crf") + 1] == "22"
        assert cmd[cmd.index("-c:a") + 1] == "copy"
    finally:
        if os.path.exists(kept_path):
            os.unlink(kept_path)

    # Non-AAC audio falls back to re-encoding as aac
    mocker.patch(
        "telegram_auto_poster.media.video._probe_video_info",
        new=mocker.AsyncMock(return_value=(1280, 720, "opus")),
    )
    result_name = await add_watermark_to_video(sample_video, "out_opus.mp4")
    assert result_name == "out_opus.mp4"
    cmd2 = list(exec_mock.await_args.args)
    assert cmd2[cmd2.index("-c:a") + 1] == "aac"


@pytest.mark.asyncio
async def test_add_watermark_to_video_bounds_concurrent_ffmpeg(
    mocker: MockerFixture, sample_video
):
    """Module-level bounded semaphore limits simultaneous ffmpeg processes."""
    mocker.patch.object(video_mod, "FFMPEG_MAX_CONCURRENCY", 1)
    mocker.patch(
        "telegram_auto_poster.media.storage.get_submission_metadata",
        new_callable=mocker.AsyncMock,
        return_value=None,
    )
    mocker.patch(
        "telegram_auto_poster.media.storage.upload_file",
        new_callable=mocker.AsyncMock,
        return_value=True,
    )
    mocker.patch(
        "telegram_auto_poster.media.video._probe_video_info",
        new=mocker.AsyncMock(return_value=(640, 480, "aac")),
    )

    in_flight = 0
    max_in_flight = 0

    async def fake_run(cmd, *, timeout, tool_name):
        nonlocal in_flight, max_in_flight
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        await asyncio.sleep(0.03)
        in_flight -= 1
        return 0, b"", b""

    mocker.patch(
        "telegram_auto_poster.media.video._run_subprocess",
        side_effect=fake_run,
    )

    await asyncio.gather(
        add_watermark_to_video(sample_video, "v1.mp4"),
        add_watermark_to_video(sample_video, "v2.mp4"),
    )
    assert max_in_flight == 1
