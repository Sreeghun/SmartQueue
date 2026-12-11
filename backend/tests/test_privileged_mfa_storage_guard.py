"""The synthetic factor adapter is restricted to disposable local storage."""

import pytest
from fastapi import HTTPException
from sqlalchemy.engine import make_url

from app.privileged_mfa_enrollment_api import _settings


@pytest.fixture(autouse=True)
def synthetic_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_IDENTITY_CODE", "120120")
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", "53" * 32)
    monkeypatch.delenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", raising=False)


@pytest.mark.parametrize("url", [
    "postgresql+psycopg://127.0.0.1/smartqueue_test",
    "postgresql+psycopg://[::1]:55463/winterfell_privileged_mfa_test",
])
def test_synthetic_configuration_allows_disposable_loopback(url: str) -> None:
    assert _settings(make_url(url)).backup_codes is None


@pytest.mark.parametrize("url", [
    "postgresql+psycopg://database.invalid/smartqueue_test",
    "postgresql+psycopg://127.0.0.1/smartqueue",
    "postgresql+psycopg://127.0.0.1/smartqueue_test?sslmode=require",
    "postgresql+psycopg2://127.0.0.1/smartqueue_test",
    "postgresql+psycopg:///smartqueue_test",
    "sqlite:///:memory:",
])
def test_synthetic_configuration_rejects_other_storage(url: str) -> None:
    # Parse configuration only; do not create a connection to any endpoint.
    with pytest.raises(HTTPException) as denied:
        _settings(make_url(url))
    assert denied.value.status_code == 404
    assert denied.value.headers == {"Cache-Control": "no-store, private", "Pragma": "no-cache"}


def test_production_does_not_activate_synthetic_configuration(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    with pytest.raises(HTTPException) as denied:
        _settings(make_url("postgresql+psycopg://127.0.0.1/smartqueue_test"))
    assert denied.value.status_code == 404
