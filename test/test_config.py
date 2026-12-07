from pathlib import Path

import pytest
import telegram_auto_poster.config as config_module
from pydantic import SecretStr, ValidationError
from telegram_auto_poster.config import (
    I18nConfig,
    ScheduleConfig,
    WatermarkVideoConfig,
)


def write_config(path: Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")


BASE_CONFIG = """
[Telegram]
api_id = 123
api_hash = aaa
username = test
target_channels = @test
[Bot]
bot_token = token
bot_username = user
bot_chat_id = 1
[Chats]
selected_chats = @test1, @test2
luba_chat = @luba
[Web]
session_secret = secret
"""


def test_missing_sections(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        """
[Telegram]
api_id = 123
api_hash = aaa
username = test
target_channels = @test
""",
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    config_module._CONFIG_CACHE = None
    with pytest.raises(ValidationError, match="(bot|web)"):
        config_module.get_config(refresh=True)


def test_missing_field(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        """
[Telegram]
api_id = 123
api_hash = aaa
username = test
# target_channels missing
[Bot]
bot_token = token
bot_username = user
bot_chat_id = 1
[Chats]
selected_chats = @test1, @test2
luba_chat = @luba
[Web]
session_secret = secret
""",
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    config_module._CONFIG_CACHE = None
    with pytest.raises(ValidationError, match="target_channels"):
        config_module.get_config(refresh=True)


def test_valid_config(tmp_path, monkeypatch):
    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.telegram.api_id == 123
    assert isinstance(conf.telegram.api_hash, SecretStr)
    assert conf.telegram.api_hash.get_secret_value() == "aaa"
    assert conf.bot.bot_chat_id == 1
    assert conf.bot.admin_ids == [1]
    assert conf.chats.selected_chats == ["@test1", "@test2"]
    assert conf.schedule.quiet_hours_start == 22
    assert conf.schedule.quiet_hours_end == 10
    assert conf.rate_limit.rate == 1
    assert conf.rate_limit.capacity == 5
    assert conf.analytics.enabled is True
    assert conf.analytics.refresh_interval_minutes == 60
    assert conf.web.https_only is False
    assert conf.web.enable_pydoc is False


def test_api_hash_is_masked_in_repr(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG.replace("api_hash = aaa", "api_hash = super_secret_hash_value"),
    )
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert "super_secret_hash_value" not in repr(conf)
    assert "super_secret_hash_value" not in str(conf)
    assert conf.telegram.api_hash.get_secret_value() == "super_secret_hash_value"


def test_empty_admin_ids_falls_back_to_bot_chat_id(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG.replace(
            "bot_chat_id = 1",
            "bot_chat_id = 42\nadmin_ids =",
        ),
    )
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.bot.admin_ids == [42]

    monkeypatch.setenv("BOT_ADMIN_IDS", "  ")
    conf_env = config_module.load_config()
    assert conf_env.bot.admin_ids == [42]


def test_ini_percent_and_utf8_cyrillic_supported(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG
        + """
[Branding]
attribution = 100% мемы %s
suggestion_caption = Предложка 100% топ
""",
    )
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.branding.attribution == "100% мемы %s"
    assert conf.branding.suggestion_caption == "Предложка 100% топ"


def test_schedule_and_watermark_video_bounds():
    with pytest.raises(ValidationError):
        ScheduleConfig(quiet_hours_start=24, quiet_hours_end=10)
    with pytest.raises(ValidationError):
        ScheduleConfig(quiet_hours_start=-1, quiet_hours_end=10)
    with pytest.raises(ValidationError):
        ScheduleConfig(quiet_hours_start=22, quiet_hours_end=25)
    with pytest.raises(ValidationError, match="max_size_percent"):
        WatermarkVideoConfig(min_size_percent=15, max_size_percent=100)
    assert ScheduleConfig(quiet_hours_start=0, quiet_hours_end=23).quiet_hours_end == 23
    assert (
        WatermarkVideoConfig(min_size_percent=10, max_size_percent=99).max_size_percent
        == 99
    )


def test_web_optional_flags_from_ini_and_env(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG + "https_only = true\nenable_pydoc = true\n",
    )
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.web.https_only is True
    assert conf.web.enable_pydoc is True

    monkeypatch.setenv("WEB_HTTPS_ONLY", "false")
    monkeypatch.setenv("WEB_ENABLE_PYDOC", "0")
    conf_override = config_module.load_config()
    assert conf_override.web.https_only is False
    assert conf_override.web.enable_pydoc is False


def test_custom_analytics_config(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG
        + """
[Analytics]
enabled = false
refresh_interval_minutes = 180
""",
    )
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()

    assert conf.analytics.enabled is False
    assert conf.analytics.refresh_interval_minutes == 180


def test_config_proxy_repr_does_not_expose_secrets(tmp_path, monkeypatch):
    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))

    config_module.get_config(refresh=True)

    proxy_repr = repr(config_module.CONFIG)
    assert proxy_repr == "<_ConfigProxy(cached=True)>"
    assert "aaa" not in proxy_repr


def test_custom_schedule_config(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG
        + """
[Schedule]
quiet_hours_start = 20
quiet_hours_end = 8
""",
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.schedule.quiet_hours_start == 20
    assert conf.schedule.quiet_hours_end == 8


def test_custom_rate_limit_config(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG
        + """
[RateLimit]
rate = 2
capacity = 10
""",
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.rate_limit.rate == 2
    assert conf.rate_limit.capacity == 10


def test_invalid_port_env(tmp_path, monkeypatch):
    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    monkeypatch.setenv("MINIO_PORT", "abc")
    config_module._CONFIG_CACHE = None
    with pytest.raises(ValidationError, match=r"minio.*port"):
        config_module.get_config(refresh=True)


def test_env_override_precedence(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG
        + """
[Schedule]
quiet_hours_start = 20
quiet_hours_end = 8
""",
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    monkeypatch.setenv("SCHEDULE_QUIET_HOURS_START", "5")
    conf = config_module.load_config()
    assert conf.schedule.quiet_hours_start == 5


def test_env_admin_ids_cast_to_int(tmp_path, monkeypatch):
    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    monkeypatch.setenv("BOT_ADMIN_IDS", "10, 20")
    conf = config_module.load_config()
    assert conf.bot.admin_ids == [10, 20]


def test_prompt_target_channel_config(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG.replace(
            "bot_chat_id = 1", "bot_chat_id = 1\nprompt_target_channel = true"
        ),
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.bot.prompt_target_channel is True


def test_branding_section(tmp_path, monkeypatch):
    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG
        + """
[Branding]
attribution = example.com/brand
suggestion_caption = Custom caption
""",
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    conf = config_module.load_config()
    assert conf.branding.attribution == "example.com/brand"
    assert conf.branding.suggestion_caption == "Custom caption"


def test_watermark_env_overrides(tmp_path, monkeypatch):
    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    monkeypatch.setenv("WATERMARK_IMAGE_SIZE_RATIO", "0.25")
    monkeypatch.setenv("WATERMARK_VIDEO_MIN_SPEED", "10")
    monkeypatch.setenv("WATERMARK_VIDEO_MAX_SPEED", "20")
    conf = config_module.load_config()
    assert conf.watermark_image.size_ratio == 0.25
    assert conf.watermark_video.min_speed == 10
    assert conf.watermark_video.max_speed == 20


def test_ocr_env_overrides(tmp_path, monkeypatch):
    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    monkeypatch.setenv("OCR_ENABLED", "false")
    monkeypatch.setenv("OCR_LANGUAGES", "eng")
    conf = config_module.load_config()
    assert conf.ocr.enabled is False
    assert conf.ocr.languages == "eng"


def test_i18n_users_default_dict_is_independent():
    first = I18nConfig()
    second = I18nConfig()

    first.users[1] = "en"
    assert second.users == {}


def test_i18n_users_env_override_unchanged(tmp_path, monkeypatch):
    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    monkeypatch.setenv("I18N_USERS", "1:en, 2:ru")

    conf = config_module.get_config(refresh=True)
    assert conf.i18n.users == {1: "en", 2: "ru"}


def test_get_config_caching_semantics(tmp_path, monkeypatch):
    config_path = tmp_path / "config.ini"
    write_config(config_path, BASE_CONFIG)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))

    first = config_module.get_config(refresh=True)
    second = config_module.get_config()
    assert first is second

    write_config(config_path, BASE_CONFIG.replace("api_id = 123", "api_id = 999"))

    cached = config_module.get_config()
    refreshed = config_module.get_config(refresh=True)

    assert cached.telegram.api_id == 123
    assert refreshed.telegram.api_id == 999
    assert refreshed is not first


def test_update_config_ini_preserves_comments_secrets_and_reloads(
    tmp_path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    original = (
        "# Top-level comment\n"
        "[Telegram]\n"
        "api_id = 123\n"
        "api_hash = top_secret_hash\n"
        "username = test\n"
        "target_channels = @old_target\n\n"
        "[Bot]\n"
        "bot_token = super_secret_token\n"
        "bot_username = user\n"
        "bot_chat_id = 1\n\n"
        "[Chats]\n"
        "# Monitored channels\n"
        "selected_chats = @test1, @test2\n"
        "luba_chat = @luba\n\n"
        "[Web]\n"
        "session_secret = secret_session_key_value_1234567890\n\n"
        "[Schedule]\n"
        "quiet_hours_start = 22\n"
        "quiet_hours_end = 10\n"
    )
    write_config(config_path, original)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    updated = config_module.update_config_ini(
        {
            "Telegram": {"target_channels": "@new_target, -100123456"},
            "Schedule": {"quiet_hours_start": "23", "quiet_hours_end": "9"},
            "Branding": {"attribution": "100% мемы %s"},
        }
    )

    assert updated.telegram.target_channels == ["@new_target", "-100123456"]
    assert updated.schedule.quiet_hours_start == 23
    assert updated.schedule.quiet_hours_end == 9
    assert updated.branding.attribution == "100% мемы %s"
    assert config_module.get_config().schedule.quiet_hours_start == 23

    written = config_path.read_text(encoding="utf-8")
    assert "# Top-level comment" in written
    assert "# Monitored channels" in written
    assert "api_hash = top_secret_hash" in written
    assert "bot_token = super_secret_token" in written
    assert "session_secret = secret_session_key_value_1234567890" in written
    assert "[Branding]" in written
    assert "attribution = 100% мемы %s" in written


def test_update_config_ini_rejects_invalid_values_without_modifying_disk(
    tmp_path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    write_config(config_path, BASE_CONFIG)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)
    before = config_path.read_text(encoding="utf-8")

    with pytest.raises(ValidationError):
        config_module.update_config_ini({"Schedule": {"quiet_hours_start": "99"}})

    with pytest.raises(ValueError, match="newline"):
        config_module.update_config_ini(
            {"Branding": {"attribution": "line1\n[Web]\nsession_secret = hacked"}}
        )

    assert config_path.read_text(encoding="utf-8") == before


def test_reload_config_if_changed_and_env_overrides(tmp_path, monkeypatch):
    config_path = tmp_path / "config.ini"
    write_config(config_path, BASE_CONFIG)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    monkeypatch.setenv("BOT_ADMIN_IDS", "1, 2")

    first = config_module.get_config(refresh=True)
    changed, same = config_module.reload_config_if_changed()
    assert changed is False
    assert same is first

    overrides = config_module.get_env_overridden_fields()
    assert overrides["bot.admin_ids"] == "BOT_ADMIN_IDS"

    write_config(
        config_path,
        BASE_CONFIG + "\n[Trash]\nretention_hours = 72\n",
    )
    changed_after, reloaded = config_module.reload_config_if_changed()
    assert changed_after is True
    assert reloaded.trash.retention_hours == 72
    assert config_module.get_config().trash.retention_hours == 72


def test_legacy_removed_ini_sections_are_ignored_cleanly(tmp_path, monkeypatch):
    config_path = tmp_path / "config.ini"
    write_config(
        config_path,
        BASE_CONFIG
        + "\n[LegacyAI]\napi_key = old_key\nmodel = legacy-flash\n"
        + "\n[LegacyCaption]\nenabled = true\ntarget_lang = en\n"
        + "\n[OCR]\nenabled = true\nlanguages = eng+rus\n",
    )
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    conf = config_module.load_config()
    assert conf.ocr.enabled is True
    assert conf.ocr.languages == "eng+rus"
    assert not hasattr(conf, "caption")


def test_wave2_filter_dedup_backlog_and_schedule_defaults_ini_and_env(
    tmp_path, monkeypatch
):
    from telegram_auto_poster.config import (
        BacklogConfig,
        DeduplicationConfig,
        FilterConfig,
    )

    write_config(tmp_path / "config.ini", BASE_CONFIG)
    monkeypatch.setenv("CONFIG_PATH", str(tmp_path / "config.ini"))
    defaults = config_module.load_config()
    assert defaults.filter == FilterConfig()
    assert defaults.filter.enabled is False
    assert defaults.filter.stop_words == []
    assert defaults.filter.skip_erid is True
    assert defaults.deduplication == DeduplicationConfig()
    assert defaults.deduplication.enabled is True
    assert defaults.deduplication.hamming_threshold == 5
    assert defaults.backlog == BacklogConfig()
    assert defaults.backlog.auto_trash_days == 0
    assert defaults.schedule.interval_minutes == 60
    assert defaults.schedule.jitter_minutes == 0
    assert defaults.schedule.low_queue_threshold == 3
    assert defaults.schedule.low_queue_alert_enabled is True

    write_config(
        tmp_path / "config.ini",
        BASE_CONFIG
        + """
[Schedule]
quiet_hours_start = 23
quiet_hours_end = 9
interval_minutes = 45
jitter_minutes = 10
low_queue_threshold = 5
low_queue_alert_enabled = false

[Filter]
enabled = true
stop_words = casino, bet, promo
stop_regex = \\berid\\b
skip_links = true
skip_buttons = true
skip_erid = false

[Deduplication]
enabled = false
hamming_threshold = 8

[Backlog]
auto_trash_days = 14
""",
    )
    ini_cfg = config_module.load_config()
    assert ini_cfg.schedule.interval_minutes == 45
    assert ini_cfg.schedule.jitter_minutes == 10
    assert ini_cfg.schedule.low_queue_threshold == 5
    assert ini_cfg.schedule.low_queue_alert_enabled is False
    assert ini_cfg.filter.enabled is True
    assert ini_cfg.filter.stop_words == ["casino", "bet", "promo"]
    assert ini_cfg.filter.stop_regex == r"\berid\b"
    assert ini_cfg.filter.skip_links is True
    assert ini_cfg.filter.skip_buttons is True
    assert ini_cfg.filter.skip_erid is False
    assert ini_cfg.deduplication.enabled is False
    assert ini_cfg.deduplication.hamming_threshold == 8
    assert ini_cfg.backlog.auto_trash_days == 14

    monkeypatch.setenv("FILTER_ENABLED", "false")
    monkeypatch.setenv("FILTER_STOP_WORDS", "spam, ads")
    monkeypatch.setenv("FILTER_STOP_REGEX", "vip")
    monkeypatch.setenv("FILTER_SKIP_LINKS", "false")
    monkeypatch.setenv("FILTER_SKIP_BUTTONS", "false")
    monkeypatch.setenv("FILTER_SKIP_ERID", "true")
    monkeypatch.setenv("DEDUPLICATION_ENABLED", "true")
    monkeypatch.setenv("DEDUPLICATION_HAMMING_THRESHOLD", "12")
    monkeypatch.setenv("BACKLOG_AUTO_TRASH_DAYS", "30")
    monkeypatch.setenv("SCHEDULE_INTERVAL_MINUTES", "90")
    monkeypatch.setenv("SCHEDULE_JITTER_MINUTES", "15")
    monkeypatch.setenv("SCHEDULE_LOW_QUEUE_THRESHOLD", "7")
    monkeypatch.setenv("SCHEDULE_LOW_QUEUE_ALERT_ENABLED", "true")

    env_cfg = config_module.load_config()
    assert env_cfg.filter.enabled is False
    assert env_cfg.filter.stop_words == ["spam", "ads"]
    assert env_cfg.filter.stop_regex == "vip"
    assert env_cfg.filter.skip_links is False
    assert env_cfg.filter.skip_buttons is False
    assert env_cfg.filter.skip_erid is True
    assert env_cfg.deduplication.enabled is True
    assert env_cfg.deduplication.hamming_threshold == 12
    assert env_cfg.backlog.auto_trash_days == 30
    assert env_cfg.schedule.interval_minutes == 90
    assert env_cfg.schedule.jitter_minutes == 15
    assert env_cfg.schedule.low_queue_threshold == 7
    assert env_cfg.schedule.low_queue_alert_enabled is True


def test_wave2_config_bounds_validation():
    from telegram_auto_poster.config import BacklogConfig, DeduplicationConfig

    with pytest.raises(ValidationError):
        ScheduleConfig(interval_minutes=4)
    with pytest.raises(ValidationError):
        ScheduleConfig(jitter_minutes=61)
    with pytest.raises(ValidationError):
        ScheduleConfig(low_queue_threshold=101)
    with pytest.raises(ValidationError):
        DeduplicationConfig(hamming_threshold=33)
    with pytest.raises(ValidationError):
        BacklogConfig(auto_trash_days=3651)
