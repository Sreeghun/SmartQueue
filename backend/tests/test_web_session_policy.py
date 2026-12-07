import pytest

from app.web_session import browser_request_allowed, valid_session_token, web_cookie_name, web_cookie_secure


def test_development_allows_only_explicit_loopback_web_origins(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SMARTQUEUE_ENV", "development")
    assert browser_request_allowed("POST", "1", "http://localhost:3000")
    assert browser_request_allowed("PATCH", "1", "http://127.0.0.1:3000")
    assert not browser_request_allowed("POST", "1", "http://localhost:8081")
    assert not browser_request_allowed("POST", "1", "http://localhost:3000.evil.example")
    assert not browser_request_allowed("POST", None, "http://localhost:3000")
    assert not browser_request_allowed("POST", "1", None)
    assert not browser_request_allowed("GET", None, None)
    assert web_cookie_name() == "wf_dev_session"
    assert not web_cookie_secure()


def test_production_cookie_requires_https_origin_and_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    monkeypatch.delenv("SMARTQUEUE_WEB_ORIGIN", raising=False)
    assert not browser_request_allowed("GET", "1", None)
    for invalid in ("http://winterfell.example", "*", "https://winterfell.example/path", "https://a@winterfell.example"):
        monkeypatch.setenv("SMARTQUEUE_WEB_ORIGIN", invalid)
        assert not browser_request_allowed("GET", "1", None)
    monkeypatch.setenv("SMARTQUEUE_WEB_ORIGIN", "https://winterfell.example")
    assert browser_request_allowed("GET", "1", None)
    assert browser_request_allowed("POST", "1", "https://winterfell.example")
    assert not browser_request_allowed("POST", "1", "https://attacker.example")
    assert not browser_request_allowed("POST", "1", "null")
    assert web_cookie_name() == "__Host-wf_session"
    assert web_cookie_secure()


def test_cookie_credential_format_is_bounded() -> None:
    assert valid_session_token("a" * 43)
    for token in ("", "a" * 44, "a" * 42, "a" * 42 + "\n", "." * 43):
        assert not valid_session_token(token)
