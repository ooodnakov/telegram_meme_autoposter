import os
from pathlib import Path

import pytest


def _read_run_bg() -> str:
    return Path("run_bg.sh").read_text(encoding="utf-8")


def test_run_bg_line_endings_and_strict_mode():
    raw = Path("run_bg.sh").read_bytes()
    assert b"\r\n" not in raw
    assert raw.endswith(b"\n")
    lines = raw.decode("utf-8").splitlines()
    assert lines[0] in ("#!/usr/bin/env bash", "#!/bin/bash")
    assert "set -euo pipefail" in lines


def test_run_bg_minio_readiness_check():
    content = _read_run_bg()
    assert "${MINIO_PORT:-9000}" in content
    assert "8999" not in content
    assert "MINIO_URL" in content
    assert "MINIO_HEALTH_URL" in content
    assert "/minio/health/live" in content
    assert "${MINIO_BASE_URL}/health" in content
    assert "--head" not in content
    assert "until $(curl" not in content
    assert 'curl -fsS --max-time 5 "${url}"' in content
    assert "MINIO_WAIT_RETRIES" in content


def test_run_bg_web_dashboard_and_bot_startup():
    content = _read_run_bg()
    assert ".venv/bin/uvicorn" in content
    assert ".venv/bin/python" in content
    assert "--no-sync" in content
    assert (
        '"${UVICORN_CMD[@]}" telegram_auto_poster.web.app:app '
        '--host 0.0.0.0 --port "${WEB_PORT:-8000}" &' in content
    )
    assert '"${PYTHON_CMD[@]}" -m telegram_auto_poster.main &' in content


def test_run_bg_signal_traps_and_supervision():
    content = _read_run_bg()
    assert 'trap "kill 0" EXIT' not in content
    assert "trap 'shutdown TERM; exit 0' TERM" in content
    assert "trap 'shutdown INT; exit 0' INT" in content
    assert 'wait -n "${WEB_PID}" "${BOT_PID}"' in content


@pytest.mark.skipif(
    os.name == "nt",
    reason="POSIX executable bit is not enforced by os.access on Windows",
)
def test_run_bg_executable():
    assert os.access("run_bg.sh", os.X_OK)
