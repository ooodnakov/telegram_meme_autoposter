# syntax=docker/dockerfile:1

FROM ghcr.io/astral-sh/uv:0.13.5 AS uv

FROM python:3.12-slim AS python-builder
ENV DEBIAN_FRONTEND=noninteractive \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy
WORKDIR /workspace

COPY --from=uv /uv /uvx /usr/local/bin/

RUN apt-get update && \
    apt-get install -y --no-install-recommends gcc && \
    rm -rf /var/lib/apt/lists/*

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

FROM oven/bun:1-slim AS frontend-builder
WORKDIR /frontend

COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile

COPY frontend ./
RUN bun run build

FROM python:3.12-slim AS runtime
ARG APP_UID=1001
ARG APP_GID=1001
ENV DEBIAN_FRONTEND=noninteractive \
    PATH="/workspace/.venv/bin:$PATH" \
    PYTHONPATH="/workspace"
WORKDIR /workspace

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    curl \
    ffmpeg \
    tesseract-ocr \
    tesseract-ocr-eng \
    tesseract-ocr-rus && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --gid "${APP_GID}" app && \
    useradd --uid "${APP_UID}" --gid app --create-home --shell /bin/bash app && \
    mkdir -p /workspace/tmp /workspace/photos /workspace/videos && \
    chown -R "${APP_UID}:${APP_GID}" /workspace

COPY --from=python-builder --chown=${APP_UID}:${APP_GID} /workspace/.venv /workspace/.venv
COPY --chown=${APP_UID}:${APP_GID} pyproject.toml uv.lock ./
COPY --chown=${APP_UID}:${APP_GID} telegram_auto_poster ./telegram_auto_poster
COPY --chown=${APP_UID}:${APP_GID} frontend/package.json ./frontend/package.json
COPY --from=frontend-builder --chown=${APP_UID}:${APP_GID} /frontend/dist ./frontend/dist
COPY run_bg.sh /run_bg.sh
RUN chmod 0755 /run_bg.sh

# Keep default runtime user compatible with host bind-mounts (photos/, videos/,
# and Telethon SQLite *.session files). To run non-root, build with host
# APP_UID/APP_GID and set `user: "${APP_UID:-1001}:${APP_GID:-1001}"` in Compose.
ENTRYPOINT ["/run_bg.sh"]
