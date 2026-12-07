import importlib
from pathlib import Path

import telegram_auto_poster.config as config_module
from fastapi.testclient import TestClient

web_app = importlib.import_module("telegram_auto_poster.web.app")


def _write_test_config(path: Path) -> None:
    path.write_text(
        "# Keep this comment\n"
        "[Telegram]\n"
        "api_id = 123\n"
        "api_hash = super_secret_api_hash\n"
        "username = test_user\n"
        "target_channels = @test_target\n\n"
        "[Bot]\n"
        "bot_token = 123456:TEST_TOKEN_DO_NOT_LEAK\n"
        "bot_username = test_bot\n"
        "bot_chat_id = 1\n"
        "admin_ids = 1, 2\n"
        "prompt_target_channel = false\n\n"
        "[Web]\n"
        "session_secret = super_secret_session_key_1234567890\n\n"
        "[Chats]\n"
        "selected_chats = @test1, @test2\n"
        "luba_chat = @luba\n\n"
        "[Schedule]\n"
        "quiet_hours_start = 22\n"
        "quiet_hours_end = 10\n\n"
        "[Gemini]\n"
        "api_key = top_secret_gemini_key\n"
        "model = gemini-1.5-flash\n",
        encoding="utf-8",
    )


def test_get_settings_config_returns_editable_fields_and_masks_secrets(
    auth_client: TestClient, tmp_path: Path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    _write_test_config(config_path)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    resp = auth_client.get("/api/settings/config")
    assert resp.status_code == 200
    body = resp.json()

    assert body["writable"] is True
    assert body["config_path"] == str(config_path)
    assert body["config"]["telegram"]["target_channels"] == ["@test_target"]
    assert body["config"]["schedule"] == {
        "quiet_hours_start": 22,
        "quiet_hours_end": 10,
    }
    assert body["config"]["gemini"] == {
        "model": "gemini-1.5-flash",
        "api_key_configured": True,
    }

    raw_text = resp.text
    assert "super_secret_api_hash" not in raw_text
    assert "TEST_TOKEN_DO_NOT_LEAK" not in raw_text
    assert "super_secret_session_key" not in raw_text
    assert "top_secret_gemini_key" not in raw_text


def test_patch_settings_config_updates_ini_runtime_and_valkey(
    auth_client: TestClient, tmp_path: Path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    _write_test_config(config_path)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    recorded_events: list[dict[str, object]] = []

    async def _capture_event(action, **kwargs):
        recorded_events.append({"action": action, **kwargs})

    monkeypatch.setattr(web_app, "_record_event", _capture_event)

    resp = auth_client.patch(
        "/api/settings/config",
        json={
            "telegram": {"target_channels": ["@chan_one", "-100999"]},
            "chats": {
                "selected_chats": ["@src_new"],
                "luba_chat": "@luba_next",
            },
            "bot": {"prompt_target_channel": True},
            "schedule": {"quiet_hours_start": 23, "quiet_hours_end": 8},
            "analytics": {"enabled": False, "refresh_interval_minutes": 30},
            "trash": {"retention_hours": 48},
            "rate_limit": {"rate": 2.5, "capacity": 12},
            "branding": {
                "attribution": "t.me/custom_memes",
                "suggestion_caption": "Предложка @custom_bot",
            },
            "caption": {"enabled": True, "target_lang": "en"},
            "gemini": {
                "model": "gemini-2.5-flash",
                "api_key": "brand_new_secret_key",
            },
            "ocr": {"enabled": False, "languages": "eng"},
            "watermark_image": {"path": "wm2.png", "size_ratio": 0.2, "opacity": 120},
            "watermark_video": {
                "path": "wm2.png",
                "min_size_percent": 10,
                "max_size_percent": 30,
                "min_speed": 60,
                "max_speed": 140,
            },
            "i18n": {"default": "en"},
        },
    )

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert "brand_new_secret_key" not in resp.text
    assert body["config"]["telegram"]["target_channels"] == ["@chan_one", "-100999"]
    assert body["config"]["schedule"] == {"quiet_hours_start": 23, "quiet_hours_end": 8}
    assert body["config"]["gemini"] == {
        "model": "gemini-2.5-flash",
        "api_key_configured": True,
    }
    assert body["runtime_selected_chats"] == ["@src_new"]
    assert web_app.TARGET_CHANNELS == ["@chan_one", "-100999"]
    assert web_app.QUIET_START == 23
    assert web_app.QUIET_END == 8

    ini_text = config_path.read_text(encoding="utf-8")
    assert "# Keep this comment" in ini_text
    assert "api_hash = super_secret_api_hash" in ini_text
    assert "bot_token = 123456:TEST_TOKEN_DO_NOT_LEAK" in ini_text
    assert "api_key = brand_new_secret_key" in ini_text
    assert "attribution = t.me/custom_memes" in ini_text
    assert "quiet_hours_start = 23" in ini_text

    # Audit event records field names but NEVER secret values
    assert len(recorded_events) == 1
    assert recorded_events[0]["action"] == "settings_update_config"
    assert "brand_new_secret_key" not in str(recorded_events[0])


def test_patch_settings_config_validation_and_guardrails(
    auth_client: TestClient, tmp_path: Path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    _write_test_config(config_path)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    # Reject unknown / secret sections
    secret_resp = auth_client.patch(
        "/api/settings/config",
        json={"web": {"session_secret": "hijacked"}},
    )
    assert secret_resp.status_code == 422

    # Forbid removing current logged-in admin (admin_ids[0] == 1)
    lockout_resp = auth_client.patch(
        "/api/settings/config",
        json={"bot": {"admin_ids": [2]}},
    )
    assert lockout_resp.status_code == 422
    assert "own admin ID" in lockout_resp.json()["detail"]

    # Reject inverted watermark video bounds
    wm_resp = auth_client.patch(
        "/api/settings/config",
        json={"watermark_video": {"min_size_percent": 40, "max_size_percent": 20}},
    )
    assert wm_resp.status_code == 422


def test_patch_settings_config_returns_409_when_read_only(
    auth_client: TestClient, tmp_path: Path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    _write_test_config(config_path)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    monkeypatch.setattr(
        web_app,
        "update_config_ini",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(
            config_module.ConfigWriteError("config.ini is mounted read-only")
        ),
    )

    resp = auth_client.patch(
        "/api/settings/config",
        json={"trash": {"retention_hours": 36}},
    )
    assert resp.status_code == 409
    assert "read-only" in resp.json()["detail"]


def test_post_settings_channels_with_persist_to_config(
    auth_client: TestClient, tmp_path: Path, monkeypatch
):
    config_path = tmp_path / "config.ini"
    _write_test_config(config_path)
    monkeypatch.setenv("CONFIG_PATH", str(config_path))
    config_module.get_config(refresh=True)

    resp = auth_client.post(
        "/api/settings/channels",
        json={
            "selected_chats": ["@persisted_a", "@persisted_b"],
            "persist_to_config": True,
        },
    )
    assert resp.status_code == 200
    assert resp.json()["default_selected_chats"] == ["@persisted_a", "@persisted_b"]
    assert "selected_chats = @persisted_a, @persisted_b" in config_path.read_text(
        encoding="utf-8"
    )
