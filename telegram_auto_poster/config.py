"""Typed configuration management using Pydantic."""

from __future__ import annotations

import configparser
import os
import re
import threading
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from loguru import logger
from pydantic import BaseModel, Field, SecretStr, model_validator


class ConfigWriteError(RuntimeError):
    """Raised when ``config.ini`` cannot be persisted to disk."""


class TelegramConfig(BaseModel):
    """Telegram API credentials and target channel settings."""

    api_id: int
    api_hash: SecretStr
    username: str
    target_channels: list[str]


class BotConfig(BaseModel):
    """Bot credentials and administrative settings."""

    bot_token: SecretStr
    bot_username: str
    bot_chat_id: int
    admin_ids: list[int] | None = None
    prompt_target_channel: bool = False

    @model_validator(mode="after")
    def default_admins(self) -> "BotConfig":
        """Populate ``admin_ids`` with ``bot_chat_id`` when not provided."""
        if not self.admin_ids:
            self.admin_ids = [self.bot_chat_id]
        return self


class WebConfig(BaseModel):
    """Web dashboard settings."""

    session_secret: SecretStr
    https_only: bool = False
    enable_pydoc: bool = False


class ChatsConfig(BaseModel):
    """Source chat identifiers."""

    selected_chats: list[str]
    luba_chat: str


class ScheduleConfig(BaseModel):
    """Posting schedule configuration."""

    quiet_hours_start: int = Field(default=22, ge=0, le=23)
    quiet_hours_end: int = Field(default=10, ge=0, le=23)
    interval_minutes: int = Field(default=60, ge=5, le=1440)
    jitter_minutes: int = Field(default=0, ge=0, le=60)
    low_queue_threshold: int = Field(default=3, ge=0, le=100)
    low_queue_alert_enabled: bool = True


class FilterConfig(BaseModel):
    """Anti-ad and spam content filtering configuration."""

    enabled: bool = False
    stop_words: list[str] = Field(default_factory=list)
    stop_regex: str = ""
    skip_links: bool = False
    skip_buttons: bool = False
    skip_erid: bool = True


class DeduplicationConfig(BaseModel):
    """Perceptual media deduplication settings."""

    enabled: bool = True
    hamming_threshold: int = Field(default=5, ge=0, le=32)


class BacklogConfig(BaseModel):
    """Pending backlog retention configuration."""

    auto_trash_days: int = Field(default=0, ge=0, le=3650)


class AnalyticsConfig(BaseModel):
    """Telegram analytics collection settings."""

    enabled: bool = True
    refresh_interval_minutes: int = Field(default=60, ge=5)


class TrashConfig(BaseModel):
    """Retention configuration for trashed media."""

    retention_hours: int = 24


class MinioConfig(BaseModel):
    """MinIO object storage connection settings."""

    host: str = "localhost"
    port: int = 9000
    url: str | None = None
    public_url: str | None = None
    access_key: SecretStr = SecretStr("minioadmin")
    secret_key: SecretStr = SecretStr("minioadmin")


class ValkeyConfig(BaseModel):
    """Valkey (Redis) connection settings."""

    host: str = "127.0.0.1"
    port: int = 6379
    password: SecretStr = SecretStr("redis")
    prefix: str = "telegram_auto_poster"


class RateLimitConfig(BaseModel):
    """Token bucket rate limiting parameters."""

    rate: float = 1.0
    capacity: int = 5


class I18nConfig(BaseModel):
    """Internationalization settings."""

    default: str = "ru"
    users: dict[int, str] = Field(default_factory=dict)


class OcrConfig(BaseModel):
    """OCR extraction settings."""

    enabled: bool = True
    languages: str = "eng+rus"


class BrandingConfig(BaseModel):
    """Branding strings used across media and captions."""

    attribution: str = "t.me/ooodnakov_memes"
    suggestion_caption: str = "Пост из предложки @ooodnakov_memes_suggest_bot"


class WatermarkImageConfig(BaseModel):
    """Watermark options for static images."""

    path: str = "wm.png"
    size_ratio: float = 0.1
    opacity: int = 40

    @model_validator(mode="after")
    def validate_values(self) -> "WatermarkImageConfig":
        """Ensure ratio and opacity are within supported ranges."""
        if not 0 < self.size_ratio <= 1:
            raise ValueError("size_ratio must be between 0 and 1")
        if not 0 <= self.opacity <= 255:
            raise ValueError("opacity must be between 0 and 255")
        return self


class WatermarkVideoConfig(BaseModel):
    """Watermark options for animated video overlays."""

    path: str = "wm.png"
    min_size_percent: int = 15
    max_size_percent: int = 25
    min_speed: int = 80
    max_speed: int = 120

    @model_validator(mode="after")
    def validate_values(self) -> "WatermarkVideoConfig":
        """Ensure percent and speed ranges are valid."""
        if self.min_size_percent <= 0:
            raise ValueError("min_size_percent must be positive")
        if self.max_size_percent >= 100:
            raise ValueError("max_size_percent must be < 100")
        if self.max_size_percent < self.min_size_percent:
            raise ValueError("max_size_percent must be >= min_size_percent")
        if self.min_speed <= 0:
            raise ValueError("min_speed must be positive")
        if self.max_speed < self.min_speed:
            raise ValueError("max_speed must be >= min_speed")
        return self


class Config(BaseModel):
    """Aggregate application configuration."""

    telegram: TelegramConfig
    bot: BotConfig
    web: WebConfig
    chats: ChatsConfig
    schedule: ScheduleConfig = ScheduleConfig()
    filter: FilterConfig = FilterConfig()
    deduplication: DeduplicationConfig = DeduplicationConfig()
    backlog: BacklogConfig = BacklogConfig()
    analytics: AnalyticsConfig = AnalyticsConfig()
    trash: TrashConfig = TrashConfig()
    minio: MinioConfig = MinioConfig()
    valkey: ValkeyConfig = ValkeyConfig()
    rate_limit: RateLimitConfig = RateLimitConfig()
    ocr: OcrConfig = OcrConfig()
    branding: BrandingConfig = BrandingConfig()
    watermark_image: WatermarkImageConfig = WatermarkImageConfig()
    watermark_video: WatermarkVideoConfig = WatermarkVideoConfig()
    timezone: str = "UTC"
    i18n: I18nConfig = I18nConfig()


ENV_MAP: dict[str, tuple[str, str | None]] = {
    "TELEGRAM_API_ID": ("telegram", "api_id"),
    "TELEGRAM_API_HASH": ("telegram", "api_hash"),
    "TELEGRAM_USERNAME": ("telegram", "username"),
    "TELEGRAM_TARGET_CHANNELS": ("telegram", "target_channels"),
    "BOT_BOT_TOKEN": ("bot", "bot_token"),
    "BOT_BOT_USERNAME": ("bot", "bot_username"),
    "BOT_BOT_CHAT_ID": ("bot", "bot_chat_id"),
    "BOT_ADMIN_IDS": ("bot", "admin_ids"),
    "BOT_PROMPT_TARGET_CHANNEL": ("bot", "prompt_target_channel"),
    "WEB_SESSION_SECRET": ("web", "session_secret"),
    "WEB_HTTPS_ONLY": ("web", "https_only"),
    "WEB_ENABLE_PYDOC": ("web", "enable_pydoc"),
    "CHATS_SELECTED_CHATS": ("chats", "selected_chats"),
    "CHATS_LUBA_CHAT": ("chats", "luba_chat"),
    "SCHEDULE_QUIET_HOURS_START": ("schedule", "quiet_hours_start"),
    "SCHEDULE_QUIET_HOURS_END": ("schedule", "quiet_hours_end"),
    "SCHEDULE_INTERVAL_MINUTES": ("schedule", "interval_minutes"),
    "SCHEDULE_JITTER_MINUTES": ("schedule", "jitter_minutes"),
    "SCHEDULE_LOW_QUEUE_THRESHOLD": ("schedule", "low_queue_threshold"),
    "SCHEDULE_LOW_QUEUE_ALERT_ENABLED": ("schedule", "low_queue_alert_enabled"),
    "FILTER_ENABLED": ("filter", "enabled"),
    "FILTER_STOP_WORDS": ("filter", "stop_words"),
    "FILTER_STOP_REGEX": ("filter", "stop_regex"),
    "FILTER_SKIP_LINKS": ("filter", "skip_links"),
    "FILTER_SKIP_BUTTONS": ("filter", "skip_buttons"),
    "FILTER_SKIP_ERID": ("filter", "skip_erid"),
    "DEDUPLICATION_ENABLED": ("deduplication", "enabled"),
    "DEDUPLICATION_HAMMING_THRESHOLD": ("deduplication", "hamming_threshold"),
    "BACKLOG_AUTO_TRASH_DAYS": ("backlog", "auto_trash_days"),
    "ANALYTICS_ENABLED": ("analytics", "enabled"),
    "ANALYTICS_REFRESH_INTERVAL_MINUTES": (
        "analytics",
        "refresh_interval_minutes",
    ),
    "TRASH_RETENTION_HOURS": ("trash", "retention_hours"),
    "MINIO_HOST": ("minio", "host"),
    "MINIO_PORT": ("minio", "port"),
    "MINIO_URL": ("minio", "url"),
    "MINIO_PUBLIC_URL": ("minio", "public_url"),
    "MINIO_ACCESS_KEY": ("minio", "access_key"),
    "MINIO_SECRET_KEY": ("minio", "secret_key"),
    "VALKEY_HOST": ("valkey", "host"),
    "VALKEY_PORT": ("valkey", "port"),
    "VALKEY_PASS": ("valkey", "password"),
    "REDIS_PREFIX": ("valkey", "prefix"),
    "RATE_LIMIT_RATE": ("rate_limit", "rate"),
    "RATE_LIMIT_CAPACITY": ("rate_limit", "capacity"),
    "OCR_ENABLED": ("ocr", "enabled"),
    "OCR_LANGUAGES": ("ocr", "languages"),
    "BRANDING_ATTRIBUTION": ("branding", "attribution"),
    "BRANDING_SUGGESTION_CAPTION": ("branding", "suggestion_caption"),
    "WATERMARK_IMAGE_PATH": ("watermark_image", "path"),
    "WATERMARK_IMAGE_SIZE_RATIO": ("watermark_image", "size_ratio"),
    "WATERMARK_IMAGE_OPACITY": ("watermark_image", "opacity"),
    "WATERMARK_VIDEO_PATH": ("watermark_video", "path"),
    "WATERMARK_VIDEO_MIN_SIZE_PERCENT": ("watermark_video", "min_size_percent"),
    "WATERMARK_VIDEO_MAX_SIZE_PERCENT": ("watermark_video", "max_size_percent"),
    "WATERMARK_VIDEO_MIN_SPEED": ("watermark_video", "min_speed"),
    "WATERMARK_VIDEO_MAX_SPEED": ("watermark_video", "max_speed"),
    "TZ": ("timezone", None),
    "I18N_DEFAULT": ("i18n", "default"),
    "I18N_USERS": ("i18n", "users"),
}


def _parse_i18n_users(value: str) -> dict[int, str]:
    """Parse a comma-separated user:lang string into a dict."""
    users: dict[int, str] = {}
    for part in value.split(","):
        if not part.strip():
            continue
        uid, _, lang = part.partition(":")
        try:
            users[int(uid.strip())] = lang.strip()
        except ValueError:
            continue
    return users


def _parse_config_parser(parser: configparser.ConfigParser) -> dict[str, Any]:
    """Convert a parsed ``ConfigParser`` into a nested dictionary."""
    data: dict[str, Any] = {}

    section_map: dict[str, tuple[str, type[BaseModel]]] = {
        "Telegram": ("telegram", TelegramConfig),
        "Web": ("web", WebConfig),
        "Schedule": ("schedule", ScheduleConfig),
        "Filter": ("filter", FilterConfig),
        "Deduplication": ("deduplication", DeduplicationConfig),
        "Backlog": ("backlog", BacklogConfig),
        "Analytics": ("analytics", AnalyticsConfig),
        "Trash": ("trash", TrashConfig),
        "Minio": ("minio", MinioConfig),
        "Valkey": ("valkey", ValkeyConfig),
        "RateLimit": ("rate_limit", RateLimitConfig),
        "OCR": ("ocr", OcrConfig),
        "Branding": ("branding", BrandingConfig),
        "WatermarkImage": ("watermark_image", WatermarkImageConfig),
        "WatermarkVideo": ("watermark_video", WatermarkVideoConfig),
    }

    for section_name, (key, model) in section_map.items():
        if parser.has_section(section_name):
            section_data = {}
            for field in model.model_fields:
                if not parser.has_option(section_name, field):
                    continue
                value = parser.get(section_name, field)
                if (section_name == "Telegram" and field == "target_channels") or (
                    section_name == "Filter" and field == "stop_words"
                ):
                    section_data[field] = [
                        c.strip() for c in value.split(",") if c.strip()
                    ]
                else:
                    section_data[field] = value
            if section_data:
                data[key] = section_data

    if parser.has_section("Bot"):
        bot_section: dict[str, Any] = {}
        for k in BotConfig.model_fields:
            if parser.has_option("Bot", k):
                if k == "admin_ids":
                    parsed_ids = [
                        int(x.strip())
                        for x in parser.get("Bot", k).split(",")
                        if x.strip()
                    ]
                    bot_section[k] = parsed_ids or None
                else:
                    bot_section[k] = parser.get("Bot", k)
        if bot_section:
            data["bot"] = bot_section

    if parser.has_section("Chats"):
        chats_section: dict[str, Any] = {}
        for k in ChatsConfig.model_fields:
            if parser.has_option("Chats", k):
                if k == "selected_chats":
                    chats_section[k] = [
                        c.strip()
                        for c in parser.get("Chats", k).split(",")
                        if c.strip()
                    ]
                else:
                    chats_section[k] = parser.get("Chats", k)
        if chats_section:
            data["chats"] = chats_section
    if parser.has_section("I18n"):
        i18n_section: dict[str, Any] = {}
        if parser.has_option("I18n", "default"):
            i18n_section["default"] = parser.get("I18n", "default")
        if parser.has_option("I18n", "users"):
            raw_users = parser.get("I18n", "users")
            i18n_section["users"] = _parse_i18n_users(raw_users)
        if i18n_section:
            data["i18n"] = i18n_section
    return data


def _load_ini(path: str) -> dict[str, Any]:
    """Parse an INI configuration file into a nested dictionary."""
    parser = configparser.ConfigParser(interpolation=None)
    parser.read(path, encoding="utf-8")
    return _parse_config_parser(parser)


def _load_ini_from_text(text: str) -> dict[str, Any]:
    """Parse raw INI configuration text into a nested dictionary."""
    parser = configparser.ConfigParser(interpolation=None)
    parser.read_string(text)
    return _parse_config_parser(parser)


def _load_env() -> dict[str, Any]:
    """Collect configuration overrides from environment variables."""
    env_data: dict[str, Any] = {}
    for env_name, (section, field) in ENV_MAP.items():
        if env_name not in os.environ:
            continue
        value: str = os.environ[env_name]
        if field is None:
            env_data[section] = value
            continue
        env_section = env_data.setdefault(section, {})
        if field in {"selected_chats", "target_channels", "stop_words"}:
            env_section[field] = [x.strip() for x in value.split(",") if x.strip()]
        elif field == "admin_ids":
            parsed_ids = [int(x.strip()) for x in value.split(",") if x.strip()]
            env_section[field] = parsed_ids or None
        elif field == "users":
            env_section[field] = _parse_i18n_users(value)
        else:
            env_section[field] = value
    return env_data


def _deep_update(base: dict[str, Any], overrides: dict[str, Any]) -> dict[str, Any]:
    """Recursively merge ``overrides`` into ``base`` and return ``base``."""
    for key, value in overrides.items():
        if key in base and isinstance(base[key], dict) and isinstance(value, dict):
            _deep_update(base[key], value)
        else:
            base[key] = value
    return base


def get_config_path() -> str:
    """Return the active ``config.ini`` path from ``CONFIG_PATH`` or default."""
    return os.getenv("CONFIG_PATH", "config.ini")


def get_env_overridden_fields() -> dict[str, str]:
    """Return a map of ``section.field`` keys currently overridden by env vars."""
    overrides: dict[str, str] = {}
    for env_name, (section, field) in ENV_MAP.items():
        if env_name not in os.environ:
            continue
        key = section if field is None else f"{section}.{field}"
        overrides[key] = env_name
    return overrides


def is_config_writable(config_path: str | None = None) -> tuple[bool, str | None]:
    """Check whether ``config.ini`` can be written on disk (including Docker `:ro` mounts)."""
    target = Path(config_path or get_config_path())
    if target.exists():
        if hasattr(os, "statvfs") and hasattr(os, "ST_RDONLY"):
            try:
                vfs = os.statvfs(target)
                if vfs.f_flag & os.ST_RDONLY:
                    return False, "config.ini is mounted read-only"
            except OSError:
                pass
        try:
            with target.open("r+b"):
                pass
            return True, None
        except OSError as exc:
            return False, str(exc)

    parent = target.parent if str(target.parent) else Path(".")
    if not parent.exists():
        return False, f"Directory does not exist: {parent}"
    if not os.access(parent, os.W_OK):
        return False, f"Directory is not writable: {parent}"
    return True, None


_INI_SECTION_RE = re.compile(r"^\s*\[([^\]]+)\]\s*(?:[#;].*)?$")
_INI_OPTION_RE = re.compile(r"^(\s*)([^=:\s][^=:]*?)(\s*[=:]\s*)(.*)$")


def _format_ini_assignment(key: str, value: str, indent: str = "") -> str:
    if value == "":
        return f"{indent}{key} ="
    return f"{indent}{key} = {value}"


def _patch_ini_text(
    original_text: str, updates: Mapping[str, Mapping[str, str]]
) -> str:
    """Update INI keys in-place while preserving comments, order, and untouched sections."""
    normalized_updates: dict[str, dict[str, tuple[str, str]]] = {}
    for raw_section, section_fields in updates.items():
        section = raw_section.strip()
        if not section or "\n" in section or "\r" in section or "]" in section:
            raise ValueError(f"Invalid INI section name: {raw_section!r}")
        if not section_fields:
            continue
        field_map: dict[str, tuple[str, str]] = {}
        for raw_key, raw_value in section_fields.items():
            key = raw_key.strip()
            value = str(raw_value).strip()
            if not key or any(ch in key for ch in ("\n", "\r", "=", ":")):
                raise ValueError(f"Invalid INI option name: {raw_key!r}")
            if "\n" in value or "\r" in value:
                raise ValueError(
                    f"INI option {section}.{key} cannot contain newline characters"
                )
            field_map[key.lower()] = (key, value)
        if field_map:
            normalized_updates[section] = field_map

    if not normalized_updates:
        return original_text

    newline = "\r\n" if "\r\n" in original_text else "\n"
    raw_lines = original_text.splitlines()

    blocks: list[tuple[str | None, list[str]]] = []
    current_section: str | None = None
    current_lines: list[str] = []
    for line in raw_lines:
        section_match = _INI_SECTION_RE.match(line)
        if section_match:
            if current_section is not None or current_lines:
                blocks.append((current_section, current_lines))
            current_section = section_match.group(1).strip()
            current_lines = [line]
        else:
            current_lines.append(line)
    if current_section is not None or current_lines:
        blocks.append((current_section, current_lines))

    handled_sections: set[str] = set()
    updated_blocks: list[tuple[str | None, list[str]]] = []

    for section_name, lines in blocks:
        if section_name is None or section_name not in normalized_updates:
            updated_blocks.append((section_name, lines))
            continue

        handled_sections.add(section_name)
        pending = dict(normalized_updates[section_name])
        seen_updated: set[str] = set()
        new_lines: list[str] = [lines[0]]

        for line in lines[1:]:
            stripped = line.lstrip()
            if not stripped or stripped.startswith(("#", ";")):
                new_lines.append(line)
                continue
            opt_match = _INI_OPTION_RE.match(line)
            if not opt_match:
                new_lines.append(line)
                continue
            indent, orig_key, _sep, _old_value = opt_match.groups()
            key_lower = orig_key.strip().lower()
            if key_lower in pending:
                _canonical_key, new_value = pending.pop(key_lower)
                seen_updated.add(key_lower)
                new_lines.append(
                    _format_ini_assignment(orig_key.strip(), new_value, indent=indent)
                )
            elif key_lower in seen_updated:
                # Drop duplicate entries for an option we already updated.
                continue
            else:
                new_lines.append(line)

        if pending:
            insert_at = len(new_lines)
            while insert_at > 1 and new_lines[insert_at - 1].strip() == "":
                insert_at -= 1
            added_lines = [
                _format_ini_assignment(canonical_key, new_value)
                for canonical_key, new_value in pending.values()
            ]
            new_lines[insert_at:insert_at] = added_lines

        updated_blocks.append((section_name, new_lines))

    for section_name, field_map in normalized_updates.items():
        if section_name in handled_sections:
            continue
        if (
            updated_blocks
            and updated_blocks[-1][1]
            and updated_blocks[-1][1][-1].strip() != ""
        ):
            updated_blocks[-1][1].append("")
        section_lines = [f"[{section_name}]"]
        for canonical_key, new_value in field_map.values():
            section_lines.append(_format_ini_assignment(canonical_key, new_value))
        updated_blocks.append((section_name, section_lines))

    merged_lines = [
        line for _section, block_lines in updated_blocks for line in block_lines
    ]
    if not merged_lines:
        return ""
    return newline.join(merged_lines) + newline


def load_config() -> Config:
    """Read configuration and return a typed ``Config`` instance."""
    config_path = get_config_path()
    data = _load_ini(config_path)
    env_overrides = _load_env()
    merged = _deep_update(data, env_overrides)

    config = Config.model_validate(merged)
    logger.bind(event="config_loaded").info(f"Config loaded: {config}")

    return config


_CONFIG_LOCK = threading.RLock()
_CONFIG_CACHE: Config | None = None
_CONFIG_STAMP: tuple[str, int, int] | None = None


def _read_config_stamp(config_path: str) -> tuple[str, int, int] | None:
    try:
        resolved = os.path.abspath(config_path)
        st = os.stat(resolved)
        return (resolved, st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def get_config(*, refresh: bool = False) -> Config:
    """Return cached configuration, optionally forcing a reload."""
    global _CONFIG_CACHE, _CONFIG_STAMP
    with _CONFIG_LOCK:
        if refresh or _CONFIG_CACHE is None:
            _CONFIG_CACHE = load_config()
            _CONFIG_STAMP = _read_config_stamp(get_config_path())
        return _CONFIG_CACHE


def reload_config_if_changed() -> tuple[bool, Config]:
    """Reload cached configuration when ``config.ini`` changed on disk."""
    global _CONFIG_CACHE, _CONFIG_STAMP
    with _CONFIG_LOCK:
        if _CONFIG_CACHE is None:
            _CONFIG_CACHE = load_config()
            _CONFIG_STAMP = _read_config_stamp(get_config_path())
            return True, _CONFIG_CACHE

        current_stamp = _read_config_stamp(get_config_path())
        if current_stamp is not None and current_stamp != _CONFIG_STAMP:
            _CONFIG_CACHE = load_config()
            _CONFIG_STAMP = current_stamp
            logger.bind(event="config_reloaded").info(
                "Reloaded configuration from updated config.ini"
            )
            return True, _CONFIG_CACHE
        return False, _CONFIG_CACHE


def update_config_ini(
    updates: Mapping[str, Mapping[str, str]],
    *,
    config_path: str | None = None,
) -> Config:
    """Validate and persist partial updates to ``config.ini`` in-place."""
    global _CONFIG_CACHE, _CONFIG_STAMP
    target_path = config_path or get_config_path()
    target = Path(target_path)

    with _CONFIG_LOCK:
        original_text = ""
        if target.exists():
            try:
                original_text = target.read_text(encoding="utf-8")
            except OSError as exc:
                raise ConfigWriteError(f"Failed to read {target}: {exc}") from exc

        patched_text = _patch_ini_text(original_text, updates)

        # Pre-validate the complete resulting config before touching disk.
        parsed_ini = _load_ini_from_text(patched_text)
        merged = _deep_update(parsed_ini, _load_env())
        validated = Config.model_validate(merged)

        # Write in-place so single-file Docker bind mounts never fail with EBUSY.
        try:
            mode = "r+" if target.exists() else "w"
            with target.open(mode, encoding="utf-8", newline="") as handle:
                handle.seek(0)
                handle.write(patched_text)
                handle.truncate()
                handle.flush()
                os.fsync(handle.fileno())
        except OSError as exc:
            raise ConfigWriteError(f"Failed to write {target}: {exc}") from exc

        if config_path is None or os.path.abspath(target_path) == os.path.abspath(
            get_config_path()
        ):
            _CONFIG_CACHE = validated
            _CONFIG_STAMP = _read_config_stamp(target_path)
            logger.bind(event="config_updated").info(
                f"Updated config.ini sections: {', '.join(sorted(updates.keys()))}"
            )
        return validated


def apply_config_to_bot_data(bot_data: dict[str, Any], cfg: Config) -> None:
    """Synchronize runtime ``application.bot_data`` fields from a ``Config``."""
    bot_data["config"] = cfg
    bot_data["target_channel_ids"] = list(cfg.telegram.target_channels)
    bot_data["quiet_hours_start"] = cfg.schedule.quiet_hours_start
    bot_data["quiet_hours_end"] = cfg.schedule.quiet_hours_end
    bot_data["prompt_target_channel"] = cfg.bot.prompt_target_channel
    bot_data["luba_chat"] = cfg.chats.luba_chat
    bot_data["admin_ids"] = list(cfg.bot.admin_ids or [])


class _ConfigProxy:
    """Backward-compatible lazy proxy for global ``CONFIG`` access."""

    def __getattr__(self, item: str) -> Any:
        return getattr(get_config(), item)

    def __repr__(self) -> str:
        return f"<_ConfigProxy(cached={_CONFIG_CACHE is not None})>"


# Backward-compatible global configuration accessor
CONFIG = _ConfigProxy()


# Define path names
BUCKET_MAIN = "telegram-auto-poster"
PHOTOS_PATH = "photos"
VIDEOS_PATH = "videos"
SCHEDULED_PATH = "scheduled"
DOWNLOADS_PATH = "downloads"
TRASH_PATH = "trash"


def __getattr__(name: str) -> Any:
    """Provide lazy module-level compatibility attributes sourced from config."""
    if name == "WATERMARK_MIN_SPEED":
        return get_config().watermark_video.min_speed
    if name == "WATERMARK_MAX_SPEED":
        return get_config().watermark_video.max_speed
    if name == "SUGGESTION_CAPTION":
        return get_config().branding.suggestion_caption
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
