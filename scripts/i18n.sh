#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOCALE_DIR="${ROOT_DIR}/telegram_auto_poster/locales"

uv run pybabel extract -F "${ROOT_DIR}/babel.cfg" -o "${LOCALE_DIR}/messages.pot" "${ROOT_DIR}"
uv run pybabel update -i "${LOCALE_DIR}/messages.pot" -d "${LOCALE_DIR}"
uv run pybabel compile -d "${LOCALE_DIR}"
