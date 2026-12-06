from __future__ import annotations

import asyncio
import importlib
import importlib.util
import json
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from loguru import logger
from pydantic import SecretStr

from telegram_auto_poster.web.app import (
    CONFIG,
    _check_session_secret_strength,
    _is_https_only,
    _load_frontend_index,
    _render_spa_shell,
    _safe_redirect_target,
    app,
)
from telegram_auto_poster.web.auth import sign_telegram_data

from .conftest import login_payload

web_app_module = importlib.import_module("telegram_auto_poster.web.app")


@pytest.mark.parametrize(
    "module_path",
    [
        "telegram_auto_poster.config._CONFIG_CACHE.web.session_secret._secret_value",
        "telegram_auto_poster.config._CONFIG_CACHE.bot.bot_token._secret_value",
        "telegram_auto_poster.web.app.os.environ",
        "telegram_auto_poster.web.app.bot.token",
        "telegram_auto_poster.web.app.app.user_middleware",
        "telegram_auto_poster_evil",
        "os.environ",
    ],
)
def test_pydoc_blocks_secret_and_attribute_traversal(
    auth_client: TestClient, monkeypatch, module_path: str
):
    # Disabled by default -> 404
    assert auth_client.get(f"/pydoc/{module_path}").status_code == 404

    # Even when explicitly enabled -> 403 for any non-allowlisted target
    monkeypatch.setenv("WEB_ENABLE_PYDOC", "true")
    resp = auth_client.get(f"/pydoc/{module_path}")
    assert resp.status_code == 403
    assert "restricted" in resp.text.lower()


def test_pydoc_root_is_reserved_and_not_spa(auth_client: TestClient):
    resp = auth_client.get("/pydoc")
    assert resp.status_code == 404


def test_allowed_pydoc_modules_exist_and_import_error_handled(mocker):
    for module_name in sorted(web_app_module.ALLOWED_PYDOC_MODULES):
        spec = importlib.util.find_spec(module_name)
        assert spec is not None, f"Allowlisted pydoc module not found: {module_name}"

    mocker.patch(
        "telegram_auto_poster.web.app.importlib.import_module",
        side_effect=ModuleNotFoundError("missing"),
    )
    assert web_app_module._render_pydoc_module("telegram_auto_poster.web.app") is None


@pytest.mark.parametrize(
    ("raw_target", "expected"),
    [
        ("/queue", "/queue"),
        ("/posts?page=2&q=cat", "/posts?page=2&q=cat"),
        ("", "/"),
        ("/\\evil.com", "/"),
        ("///evil.com", "/"),
        ("//evil.com", "/"),
        ("https://evil.com/phish", "/"),
        ("javascript:alert(1)", "/"),
        ("/queue\r\nLocation: https://evil.com", "/"),
        ("/queue evil", "/"),
        ("/\tevil.com", "/"),
    ],
)
def test_safe_redirect_target_blocks_open_redirects(raw_target: str, expected: str):
    assert _safe_redirect_target(raw_target) == expected


@pytest.mark.parametrize("malicious_next", ["/\\evil.com", "///evil.com", "//evil.com"])
def test_language_form_endpoint_blocks_open_redirect(malicious_next: str):
    with TestClient(app) as client:
        resp = client.post(
            "/language",
            data={"lang": "en", "next": malicious_next},
            follow_redirects=False,
        )
        assert resp.status_code == 303
        assert resp.headers["location"] == "/"


def test_action_and_manual_schedule_reject_invalid_origin(auth_client: TestClient):
    resp = auth_client.post(
        "/api/actions",
        json={"action": "ok", "origin": "/evil.com", "path": "photos/a.jpg"},
    )
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Invalid origin"

    resp = auth_client.post(
        "/api/batch/manual-schedule",
        json={
            "scheduled_at": "2026-03-08T14:00:00Z",
            "origin": "evil",
            "path": "photos/batch_a.jpg",
        },
    )
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Invalid origin"


def test_legacy_form_routes_and_get_logout_removed(auth_client: TestClient):
    # GET /logout must not clear the session (WEB-3)
    get_logout = auth_client.get("/logout", follow_redirects=False)
    assert get_logout.status_code in {404, 405}
    assert auth_client.get("/api/session").status_code == 200

    # Legacy form mutation routes removed (WEB-2/WEB-3/WEB-17)
    for legacy_path in (
        "/action",
        "/batch/send",
        "/batch/manual_schedule",
        "/queue/schedule",
        "/queue/unschedule",
        "/trash/untrash",
        "/trash/delete",
        "/events/reset",
        "/stats/reset",
        "/leaderboard/reset",
    ):
        resp = auth_client.post(legacy_path, data={})
        assert resp.status_code in {404, 405}

    # POST /logout works and clears session
    post_logout = auth_client.post("/logout")
    assert post_logout.status_code == 200
    assert auth_client.get("/api/session").status_code == 401


def test_csrf_blocks_cross_site_and_mismatched_origin_or_referer(
    auth_client: TestClient,
):
    assert (
        auth_client.post(
            "/api/session/language",
            json={"language": "en"},
            headers={"Sec-Fetch-Site": "cross-site"},
        ).status_code
        == 403
    )
    assert (
        auth_client.post(
            "/api/session/language",
            json={"language": "en"},
            headers={"Origin": "https://evil.example.com"},
        ).status_code
        == 403
    )
    assert (
        auth_client.post(
            "/api/session/language",
            json={"language": "en"},
            headers={"Origin": "null"},
        ).status_code
        == 403
    )
    assert (
        auth_client.post(
            "/api/session/language",
            json={"language": "en"},
            headers={"Referer": "https://evil.example.com/attack"},
        ).status_code
        == 403
    )
    # Cross-site POST to public /language is also blocked
    assert (
        auth_client.post(
            "/language",
            data={"lang": "en", "next": "/"},
            headers={"Origin": "https://evil.example.com"},
        ).status_code
        == 403
    )


def test_csrf_allows_same_origin_and_reverse_proxy_headers(auth_client: TestClient):
    resp_direct = auth_client.post(
        "/api/session/language",
        json={"language": "en"},
        headers={
            "Origin": "http://testserver",
            "Sec-Fetch-Site": "same-origin",
        },
    )
    assert resp_direct.status_code == 200

    # Simulates Nginx Proxy Manager terminating HTTPS -> http://telegram_auto_poster:8000
    resp_proxy = auth_client.post(
        "/api/session/language",
        json={"language": "ru"},
        headers={
            "Host": "telegram_auto_poster:8000",
            "X-Forwarded-Host": "memes.example.com",
            "X-Forwarded-Proto": "https",
            "Origin": "https://memes.example.com",
            "Referer": "https://memes.example.com/settings",
            "Sec-Fetch-Site": "same-origin",
        },
    )
    assert resp_proxy.status_code == 200


def test_https_only_helper_and_weak_secret_warning(monkeypatch):
    monkeypatch.delenv("WEB_HTTPS_ONLY", raising=False)
    assert _is_https_only() is False

    monkeypatch.setenv("WEB_HTTPS_ONLY", "true")
    assert _is_https_only() is True

    messages: list[str] = []
    sink_id = logger.add(lambda msg: messages.append(str(msg)), level="WARNING")
    try:
        monkeypatch.setattr(CONFIG.web, "session_secret", SecretStr("change_me"))
        _check_session_secret_strength()
        assert any("weak or uses the default placeholder" in m for m in messages)

        messages.clear()
        monkeypatch.setattr(CONFIG.web, "session_secret", SecretStr("x" * 40))
        _check_session_secret_strength()
        assert messages == []
    finally:
        logger.remove(sink_id)


def test_telegram_auth_replay_protection_blocks_reused_hash():
    payload = login_payload(CONFIG.bot.admin_ids[0])
    with TestClient(app) as client:
        first = client.get("/auth", params=payload)
        assert first.status_code == 200

        replay_get = client.get("/auth", params=payload)
        assert replay_get.status_code == 400
        assert "already used" in replay_get.text.lower()

        replay_post = client.post("/auth", json=payload)
        assert replay_post.status_code == 400
        assert "already used" in replay_post.text.lower()


def test_auth_post_validates_malformed_json_and_types():
    with TestClient(app) as client:
        assert (
            client.post(
                "/auth",
                content="{not-json",
                headers={"Content-Type": "application/json"},
            ).status_code
            == 400
        )
        for bad_body in ([], None, "string", 123):
            resp = client.post("/auth", json=bad_body)
            assert resp.status_code == 400

        now = int(time.time())
        bad_id_payload: dict[str, object] = {"id": "not-an-int", "auth_date": now}
        bad_id_payload["hash"] = sign_telegram_data(
            bad_id_payload,  # type: ignore[arg-type]
            CONFIG.bot.bot_token.get_secret_value(),
        )
        assert client.post("/auth", json=bad_id_payload).status_code == 400

        bool_id_payload: dict[str, object] = {"id": True, "auth_date": now}
        bool_id_payload["hash"] = sign_telegram_data(
            bool_id_payload,  # type: ignore[arg-type]
            CONFIG.bot.bot_token.get_secret_value(),
        )
        assert client.post("/auth", json=bool_id_payload).status_code == 400


def test_auth_clears_stale_username_and_preserves_language():
    admin_id = CONFIG.bot.admin_ids[0]
    now = int(time.time())
    first_payload = login_payload(admin_id, auth_date=now - 2, username="first_admin")
    second_payload = login_payload(admin_id, auth_date=now - 1, username=None)

    with TestClient(app) as client:
        assert client.post("/auth", json=first_payload).status_code == 200
        assert (
            client.post("/api/session/language", json={"language": "en"}).status_code
            == 200
        )
        assert client.get("/api/session").json()["username"] == "first_admin"

        # Logging in without a username must clear stale username while preserving language
        assert client.post("/auth", json=second_payload).status_code == 200
        session = client.get("/api/session").json()
        assert session["username"] is None
        assert session["language"] == "en"


def test_auth_get_wraps_window_opener_in_try_catch():
    payload = login_payload(CONFIG.bot.admin_ids[0])
    with TestClient(app) as client:
        resp = client.get("/auth", params=payload)
        assert resp.status_code == 200
        assert "try {" in resp.text
        assert "catch" in resp.text
        assert 'window.location.href = "/"' in resp.text


def test_spa_shell_escapes_script_injection_in_config(monkeypatch, tmp_path):
    evil = '</script><script>alert("xss")</script>&"'
    monkeypatch.setattr(CONFIG.bot, "bot_username", evil)
    monkeypatch.setattr(CONFIG.i18n, "default", "en</script>")

    # Fallback HTML path (missing index.html)
    monkeypatch.setattr(web_app_module, "FRONTEND_INDEX", tmp_path / "missing.html")
    fallback_resp = _render_spa_shell()
    body = fallback_resp.body.decode("utf-8")
    assert '</script><script>alert("xss")' not in body
    assert "\\u003c/script\\u003e" in body

    # Built index.html path + mtime cache verification
    built_index = tmp_path / "index.html"
    built_index.write_text(
        "<!doctype html><html><head><title>App</title></head><body><div id='root'></div></body></html>",
        encoding="utf-8",
    )
    monkeypatch.setattr(web_app_module, "FRONTEND_INDEX", built_index)
    built_resp = _render_spa_shell()
    built_body = built_resp.body.decode("utf-8")
    assert '</script><script>alert("xss")' not in built_body
    assert "\\u003c/script\\u003e" in built_body

    # Verify extracted JSON parses back to exact values
    marker = "window.__TELEGRAM_AUTO_POSTER__ = "
    start = built_body.index(marker) + len(marker)
    end = built_body.index(";</script>", start)
    parsed = json.loads(built_body[start:end])
    assert parsed == {"botUsername": evil, "defaultLanguage": "en</script>"}

    # Verify _load_frontend_index caches without re-reading unchanged file
    first_read = _load_frontend_index()
    assert first_read is not None
    assert _load_frontend_index() == first_read


def test_health_and_public_config_endpoints_are_public(mocker):
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.headers["content-type"].startswith("application/json")
        assert health.json() == {"status": "ok", "checks": {"valkey": "ok"}}

        cfg = client.get("/api/config")
        assert cfg.status_code == 200
        assert cfg.json() == {
            "botUsername": CONFIG.bot.bot_username,
            "defaultLanguage": CONFIG.i18n.default,
        }

    # Degraded Valkey health check still responds quickly with JSON (never SPA HTML)
    fake_client = SimpleNamespace(
        ping=mocker.AsyncMock(side_effect=RuntimeError("valkey down"))
    )
    mocker.patch(
        "telegram_auto_poster.web.app.get_async_redis_client",
        return_value=fake_client,
    )
    with TestClient(app) as client:
        degraded = client.get("/health")
        assert degraded.status_code == 200
        assert degraded.json() == {
            "status": "degraded",
            "checks": {"valkey": "unavailable"},
        }


@pytest.mark.asyncio
async def test_lifespan_initializes_and_cleans_up_tasks_and_bot(mocker):
    stats_init = mocker.patch(
        "telegram_auto_poster.web.app.stats.initialize",
        new=mocker.AsyncMock(),
    )
    jobs_init = mocker.patch(
        "telegram_auto_poster.web.app.job_manager.initialize",
        new=mocker.AsyncMock(),
    )
    bot_shutdown = mocker.AsyncMock()
    mocker.patch(
        "telegram_auto_poster.web.app.bot",
        new=SimpleNamespace(shutdown=bot_shutdown),
    )

    never_ending = asyncio.create_task(asyncio.sleep(60))
    web_app_module.job_manager._tasks["test_dummy"] = never_ending
    try:
        async with web_app_module.lifespan(app):
            stats_init.assert_awaited_once()
            jobs_init.assert_awaited_once()
        assert never_ending.cancelled()
        bot_shutdown.assert_awaited_once()
    finally:
        web_app_module.job_manager._tasks.pop("test_dummy", None)
        if not never_ending.done():
            never_ending.cancel()
