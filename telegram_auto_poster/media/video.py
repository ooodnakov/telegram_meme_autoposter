"""Video processing utilities for watermarking and uploading."""

import asyncio
import json
import os
import random
import tempfile
from pathlib import Path
from typing import Any

from loguru import logger

from telegram_auto_poster.config import BUCKET_MAIN, CONFIG, VIDEOS_PATH
from telegram_auto_poster.media import upload_processed_media

FFPROBE_TIMEOUT_SECONDS = 30.0
FFMPEG_TIMEOUT_SECONDS = 600.0


async def _terminate_subprocess(proc: asyncio.subprocess.Process) -> None:
    """Ensure a running subprocess is terminated and reaped."""
    if proc.returncode is not None:
        return
    try:
        proc.kill()
    except ProcessLookupError:
        return
    try:
        await proc.wait()
    except Exception:
        pass


async def _run_subprocess(
    cmd: list[str],
    *,
    timeout: float,
    tool_name: str,
) -> tuple[int, bytes, bytes]:
    """Run an external command with timeout and cancellation cleanup."""
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError as exc:
        await _terminate_subprocess(proc)
        raise RuntimeError(f"{tool_name} timed out after {timeout}s") from exc
    except asyncio.CancelledError:
        await _terminate_subprocess(proc)
        raise
    returncode = proc.returncode if proc.returncode is not None else -1
    return returncode, out, err


def _extract_stream_rotation(stream: dict[str, Any]) -> int:
    """Extract display rotation angle in degrees from an ffprobe video stream."""
    tags = stream.get("tags")
    if isinstance(tags, dict) and "rotate" in tags:
        try:
            return int(round(float(tags["rotate"])))
        except (TypeError, ValueError):
            pass

    side_data_list = stream.get("side_data_list")
    if isinstance(side_data_list, list):
        for entry in side_data_list:
            if isinstance(entry, dict) and "rotation" in entry:
                try:
                    return int(round(float(entry["rotation"])))
                except (TypeError, ValueError):
                    continue
    return 0


async def _probe_video_size(
    path: str,
    *,
    timeout: float = FFPROBE_TIMEOUT_SECONDS,
) -> tuple[int, int]:
    """Return the display width and height of the first video stream."""
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height:stream_tags=rotate:stream_side_data=rotation",
        "-of",
        "json",
        path,
    ]
    returncode, out, err = await _run_subprocess(
        cmd, timeout=timeout, tool_name="ffprobe"
    )
    if returncode != 0:
        err_text = err.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"ffprobe failed with exit code {returncode}: {err_text}")

    try:
        info = json.loads(out.decode("utf-8", errors="replace"))
    except ValueError as exc:
        raise RuntimeError(f"ffprobe returned invalid JSON for {path}") from exc

    streams = info.get("streams") if isinstance(info, dict) else None
    if not isinstance(streams, list) or not streams:
        raise RuntimeError(f"ffprobe returned no video streams for {path}")

    stream = streams[0]
    try:
        w = int(stream["width"])
        h = int(stream["height"])
    except (KeyError, TypeError, ValueError) as exc:
        raise RuntimeError(f"ffprobe returned invalid dimensions for {path}") from exc

    if w <= 0 or h <= 0:
        raise RuntimeError(
            f"ffprobe returned non-positive dimensions ({w}x{h}) for {path}"
        )

    rotation = _extract_stream_rotation(stream)
    if abs(rotation) % 180 == 90:
        w, h = h, w

    return w, h


async def add_watermark_to_video(
    input_path: str,
    output_filename: str,
    user_metadata: dict | None = None,
    media_hash: str | None = None,
    group_id: str | None = None,
) -> str:
    """Add watermark to a video with bouncing animation.

    Args:
        input_path: Path to the local file.
        output_filename: Name for the output file in MinIO.
        user_metadata: Optional submission metadata.
        media_hash: Optional hash used for deduplication.
        group_id: Optional identifier for media groups/albums.

    Returns:
        output_filename: Name of the processed video in MinIO.

    """
    temp_output = None

    try:
        temp_output = tempfile.NamedTemporaryFile(delete=False, suffix=".mp4")
        temp_output.close()
        output_path = temp_output.name

        video_cfg = CONFIG.watermark_video
        branding = CONFIG.branding
        watermark_path = str(Path(video_cfg.path).expanduser())

        # 1. Get post-rotation video dimensions
        v_w, v_h = await _probe_video_size(input_path)

        # 2. Calculate final watermark width, guaranteed < min(v_w, v_h) when possible
        wm_percent = random.randint(
            video_cfg.min_size_percent, video_cfg.max_size_percent
        )
        max_wm = max(1, min(v_w, v_h) - 1)
        wm_w = min(max_wm, max(1, int(min(v_w, v_h) * wm_percent / 100)))

        # Define diagonal bouncing movement for watermark with safe zero-span guards.
        speed_x = random.randint(video_cfg.min_speed, video_cfg.max_speed)
        speed_y = random.randint(video_cfg.min_speed, video_cfg.max_speed)
        span_x = v_w - wm_w
        span_y = v_h - wm_w
        x_expr = (
            f"if(gt(mod(t*{speed_x},2*{span_x}),{span_x}), "
            f"2*{span_x}-mod(t*{speed_x},2*{span_x}), mod(t*{speed_x},2*{span_x}))"
            if span_x > 0
            else "0"
        )
        y_expr = (
            f"if(gt(mod(t*{speed_y},2*{span_y}),{span_y}), "
            f"2*{span_y}-mod(t*{speed_y},2*{span_y}), mod(t*{speed_y},2*{span_y}))"
            if span_y > 0
            else "0"
        )
        filter_complex = (
            f"[1]scale={wm_w}:{wm_w}[wm];[0][wm]overlay=x='{x_expr}':y='{y_expr}'"
        )

        metadata_args: list[str] = []
        if branding.attribution:
            for tag in ("title", "comment", "copyright", "description"):
                metadata_args.extend(["-metadata", f"{tag}={branding.attribution}"])

        cmd = [
            "ffmpeg",
            "-y",
            "-i",
            input_path,
            "-i",
            watermark_path,
        ]
        cmd.extend(metadata_args)
        cmd.extend(
            [
                "-filter_complex",
                filter_complex,
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-preset",
                "slow",
                "-crf",
                "18",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
                output_path,
            ]
        )

        logger.info(f"Running ffmpeg command on video {input_path}")
        returncode, _, err = await _run_subprocess(
            cmd, timeout=FFMPEG_TIMEOUT_SECONDS, tool_name="ffmpeg"
        )

        if returncode != 0:
            err_text = err.decode("utf-8", errors="replace")
            raise RuntimeError(f"ffmpeg error:\n{err_text}")

        output_object = os.path.basename(output_filename)
        await upload_processed_media(
            output_path,
            bucket=BUCKET_MAIN,
            object_name=f"{VIDEOS_PATH}/{output_object}",
            user_metadata=user_metadata,
            original_name=input_path,
            media_hash=media_hash,
            group_id=group_id,
            media_label="video",
        )

        logger.info(
            f"Processed video and saved to MinIO: {BUCKET_MAIN}/{VIDEOS_PATH}/{output_object}"
        )
        return output_filename

    finally:
        if temp_output and os.path.exists(temp_output.name):
            os.unlink(temp_output.name)
