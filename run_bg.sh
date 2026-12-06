#!/usr/bin/env bash
set -euo pipefail

echo "Starting Telegram Meme Autoposter..."

# Resolve S3/MinIO/RustFS health probe URLs:
# - If MINIO_HEALTH_URL is explicitly set, probe only that URL.
# - Otherwise derive base from MINIO_URL (when set) or MINIO_HOST/MINIO_PORT (default port 9000)
#   and probe GET /minio/health/live (MinIO) with fallback to GET /health (RustFS).
if [ -n "${MINIO_HEALTH_URL:-}" ]; then
  S3_HEALTH_URLS=("${MINIO_HEALTH_URL}")
else
  if [ -n "${MINIO_URL:-}" ]; then
    MINIO_BASE_URL="${MINIO_URL%/}"
    case "${MINIO_BASE_URL}" in
      http://*|https://*) ;;
      *) MINIO_BASE_URL="http://${MINIO_BASE_URL}" ;;
    esac
  else
    MINIO_BASE_URL="http://${MINIO_HOST:-minio}:${MINIO_PORT:-9000}"
  fi
  S3_HEALTH_URLS=(
    "${MINIO_BASE_URL}/minio/health/live"
    "${MINIO_BASE_URL}/health"
  )
fi

MINIO_WAIT_RETRIES="${MINIO_WAIT_RETRIES:-30}"
MINIO_WAIT_INTERVAL="${MINIO_WAIT_INTERVAL:-5}"

probe_s3_health() {
  local url
  for url in "${S3_HEALTH_URLS[@]}"; do
    if curl -fsS --max-time 5 "${url}" >/dev/null 2>&1; then
      echo "S3 storage is ready at ${url}!"
      return 0
    fi
  done
  return 1
}

# Wait for S3/MinIO/RustFS to be ready with finite retries and per-request timeout
echo "Waiting for S3 storage to be ready (probing: ${S3_HEALTH_URLS[*]})..."
attempt=0
until probe_s3_health; do
  attempt=$((attempt + 1))
  if [ "${attempt}" -ge "${MINIO_WAIT_RETRIES}" ]; then
    echo "Error: S3 storage did not become ready after ${MINIO_WAIT_RETRIES} attempts (probed: ${S3_HEALTH_URLS[*]})." >&2
    exit 1
  fi
  echo "Waiting for S3 storage (${attempt}/${MINIO_WAIT_RETRIES}; probed: ${S3_HEALTH_URLS[*]})..."
  sleep "${MINIO_WAIT_INTERVAL}"
done

APP_DIR="${APP_DIR:-/workspace}"
if [ ! -d "${APP_DIR}" ]; then
  APP_DIR="$(cd "$(dirname "$0")" && pwd)"
fi

# Create directories for temporary files
mkdir -p "${APP_DIR}/tmp" "${APP_DIR}/photos" "${APP_DIR}/videos"

if [ ! -f "${APP_DIR}/frontend/dist/index.html" ]; then
  echo "Frontend build not found at ${APP_DIR}/frontend/dist/index.html"
  echo "Build it with: cd frontend && npm install && npm run build"
fi

# Prefer the pre-built virtualenv directly; fall back to offline uv without re-syncing
if [ -x "${APP_DIR}/.venv/bin/uvicorn" ] && [ -x "${APP_DIR}/.venv/bin/python" ]; then
  UVICORN_CMD=("${APP_DIR}/.venv/bin/uvicorn")
  PYTHON_CMD=("${APP_DIR}/.venv/bin/python")
else
  UVICORN_CMD=(uv run --offline --no-sync uvicorn)
  PYTHON_CMD=(uv run --offline --no-sync python)
fi

WEB_PID=""
BOT_PID=""

shutdown() {
  local sig="${1:-TERM}"
  echo "Received ${sig}, shutting down..."
  if [ -n "${BOT_PID}" ] && kill -0 "${BOT_PID}" 2>/dev/null; then
    kill "-${sig}" "${BOT_PID}" 2>/dev/null || true
  fi
  if [ -n "${WEB_PID}" ] && kill -0 "${WEB_PID}" 2>/dev/null; then
    kill "-${sig}" "${WEB_PID}" 2>/dev/null || true
  fi
  if [ -n "${BOT_PID}" ]; then
    wait "${BOT_PID}" 2>/dev/null || true
  fi
  if [ -n "${WEB_PID}" ]; then
    wait "${WEB_PID}" 2>/dev/null || true
  fi
}

trap 'shutdown TERM; exit 0' TERM
trap 'shutdown INT; exit 0' INT

# Start the web dashboard
echo "Starting web dashboard..."
"${UVICORN_CMD[@]}" telegram_auto_poster.web.app:app --host 0.0.0.0 --port "${WEB_PORT:-8000}" &
WEB_PID=$!

# Start the bot application
echo "Starting application..."
"${PYTHON_CMD[@]}" -m telegram_auto_poster.main &
BOT_PID=$!

# Supervise both children: if either exits, stop the other and propagate exit status
set +e
wait -n "${WEB_PID}" "${BOT_PID}"
EXIT_CODE=$?
set -e

echo "A child process exited with code ${EXIT_CODE}; stopping remaining processes..."
shutdown TERM
exit "${EXIT_CODE}"
