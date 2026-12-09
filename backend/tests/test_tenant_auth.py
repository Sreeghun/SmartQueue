import os
from collections.abc import Iterator
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import create_engine, text

from app.main import app

MOCK_CODE = "640625"


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    database_url = os.environ.get("TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("TEST_DATABASE_URL requires an isolated migrated PostgreSQL database.")
    monkeypatch.setenv("DATABASE_URL", database_url)
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOCK_OTP", "true")
    monkeypatch.setenv("SMARTQUEUE_MOCK_OTP_CODE", MOCK_CODE)
    with TestClient(app, client=(uuid4().hex, 50000)) as test_client:
        assert test_client.get("/readyz").status_code == 200
        yield test_client


def challenge(client: TestClient, identifier: str) -> str:
    response = client.post(
        "/api/v1/auth/register", json={"channel": "email", "identifier": identifier},
    )
    assert response.status_code == 202, response.text
    assert set(response.json()) == {"challenge_id", "expires_at", "resend_after"}
    for field in ("expires_at", "resend_after"):
        dt = datetime.fromisoformat(response.json()[field])
        assert dt.utcoffset() == UTC.utcoffset(dt)
    return str(response.json()["challenge_id"])


def verify(client: TestClient, challenge_id: str, code: str = MOCK_CODE) -> Response:
    return client.post("/api/v1/auth/verify-otp", json={"challenge_id": challenge_id, "code": code})


def identity() -> str:
    return f"qa+{uuid4().hex}@example.com"


def authenticate(client: TestClient) -> dict[str, str]:
    response = verify(client, challenge(client, identity()))
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def tenant_payload() -> dict[str, str]:
    return {
        "name": "Synthetic service centre",
        "category": "test",
        "slug": f"qa-{uuid4().hex}",
        "timezone": "Asia/Kolkata",
    }


def test_tenant_lists_only_own_memberships_and_cursors_are_bound(client: TestClient) -> None:
    owner = authenticate(client)
    outsider = authenticate(client)
    assert client.get("/api/v1/tenants").status_code == 401
    created = []
    for _ in range(2):
        result = client.post("/api/v1/tenants", headers=owner, json=tenant_payload())
        assert result.status_code == 201
        assert result.json()["role"] == "owner"
        created.append(result.json()["id"])
    assert client.get("/api/v1/tenants", headers=outsider).json()["items"] == []
    first = client.get("/api/v1/tenants", headers=owner, params={"limit": 1}).json()
    params = {"limit": 1, "cursor": first["next_cursor"]}
    second = client.get("/api/v1/tenants", headers=owner, params=params).json()
    assert second["next_cursor"] is None
    assert {first["items"][0]["id"], second["items"][0]["id"]} == set(created)
    assert client.get("/api/v1/tenants", headers=outsider, params=params).status_code == 422
    with app.state.engine.begin() as connection:
        connection.execute(
            text("UPDATE tenant_memberships SET status = 'inactive' WHERE tenant_id = :id"),
            {"id": UUID(created[0])},
        )
    remaining = client.get("/api/v1/tenants", headers=owner).json()["items"]
    assert [item["id"] for item in remaining] == [created[1]]


def test_tenant_duplicate_slug_conflicts_without_creating_membership(client: TestClient) -> None:
    owner = authenticate(client)
    outsider = authenticate(client)
    payload = tenant_payload()
    assert client.post("/api/v1/tenants", headers=owner, json=payload).status_code == 201
    response = client.post("/api/v1/tenants", headers=outsider, json=payload)
    assert response.status_code == 409
    assert set(response.json()) == {"code", "message", "request_id"}
    assert client.get("/api/v1/tenants", headers=outsider).json()["items"] == []


def test_tenant_creation_defaults_timezone_and_validates_explicit_zone(client: TestClient) -> None:
    owner = authenticate(client)
    implicit = tenant_payload()
    implicit.pop("timezone")
    defaulted = client.post("/api/v1/tenants", headers=owner, json=implicit)
    assert defaulted.status_code == 201
    assert defaulted.json()["timezone"] == "Asia/Kolkata"

    explicit = client.post(
        "/api/v1/tenants", headers=owner, json=tenant_payload() | {"timezone": "Asia/Kathmandu"},
    )
    assert explicit.status_code == 201
    assert explicit.json()["timezone"] == "Asia/Kathmandu"
    tenants = client.get("/api/v1/tenants", headers=owner).json()["items"]
    assert {item["id"]: item["timezone"] for item in tenants} == {
        defaulted.json()["id"]: "Asia/Kolkata",
        explicit.json()["id"]: "Asia/Kathmandu",
    }

    for invalid_zone in ("Invalid/Zone", "", None):
        invalid = client.post(
            "/api/v1/tenants", headers=owner, json=tenant_payload() | {"timezone": invalid_zone},
        )
        assert invalid.status_code == 422


def test_otp_is_one_use_and_throttled(client: TestClient) -> None:
    identifier = identity()
    challenge_id = challenge(client, identifier)
    resend = client.post(
        "/api/v1/auth/login", json={"channel": "email", "identifier": identifier},
    )
    assert resend.status_code == 429
    assert resend.headers["Retry-After"] == "30"
    assert verify(client, challenge_id).status_code == 200
    assert verify(client, challenge_id).status_code == 401

    invalid_challenge = challenge(client, identity())
    for _ in range(5):
        assert verify(client, invalid_challenge, "000000").status_code == 401
    assert verify(client, invalid_challenge).status_code == 429


def test_login_returns_session_for_registered_identity(client: TestClient) -> None:
    identifier = identity()
    registration = challenge(client, identifier)
    registered = verify(client, registration)
    assert registered.status_code == 200
    with app.state.engine.begin() as connection:
        connection.execute(
            text("UPDATE otp_challenges SET created_at = now() - interval '31 seconds' WHERE id = :id"),
            {"id": UUID(registration)},
        )
    login = client.post(
        "/api/v1/auth/login", json={"channel": "email", "identifier": identifier},
    )
    assert login.status_code == 202
    verified = verify(client, login.json()["challenge_id"])
    assert verified.status_code == 200
    assert verified.json()["user_id"] == registered.json()["user_id"]
    assert verified.json()["access_token"] != registered.json()["access_token"]


def test_expired_otp_is_rejected(client: TestClient) -> None:
    challenge_id = challenge(client, identity())
    engine = create_engine(os.environ["TEST_DATABASE_URL"], hide_parameters=True)
    try:
        with engine.begin() as connection:
            connection.execute(
                text("UPDATE otp_challenges SET expires_at = now() WHERE id = :id"),
                {"id": UUID(challenge_id)},
            )
    finally:
        engine.dispose()
    assert verify(client, challenge_id).status_code == 401


def test_health_and_redacted_validation_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://localhost/synthetic")
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.delenv("SMARTQUEUE_ENV", raising=False)
    monkeypatch.delenv("SMARTQUEUE_ENABLE_MOCK_OTP", raising=False)
    with TestClient(app) as client:
        assert client.get("/healthz").json() == {"status": "ok"}
        response = client.post(
            "/api/v1/auth/login", json={"channel": "email", "identifier": "synthetic-private-value"},
        )
        assert response.status_code == 422
        assert set(response.json()) == {"code", "message", "request_id"}
        assert response.json()["request_id"] == response.headers["X-Request-ID"]
        assert response.headers["Cache-Control"] == "no-store"
        assert "synthetic-private-value" not in response.text
        disabled = client.post(
            "/api/v1/auth/login", json={"channel": "email", "identifier": identity()},
        )
        assert disabled.status_code == 503


@pytest.mark.parametrize("environment", [None, "production"])
def test_mock_otp_in_production_fails_startup(
    monkeypatch: pytest.MonkeyPatch, environment: str | None,
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://localhost/synthetic")
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOCK_OTP", "true")
    monkeypatch.setenv("SMARTQUEUE_MOCK_OTP_CODE", MOCK_CODE)
    if environment is None:
        monkeypatch.delenv("SMARTQUEUE_ENV", raising=False)
    else:
        monkeypatch.setenv("SMARTQUEUE_ENV", environment)
    with pytest.raises(RuntimeError, match="Mock OTP is forbidden in production"):
        with TestClient(app):
            pass


def test_unknown_environment_fails_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://localhost/synthetic")
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENV", "local")
    monkeypatch.delenv("SMARTQUEUE_ENABLE_MOCK_OTP", raising=False)
    with pytest.raises(RuntimeError, match="SMARTQUEUE_ENV must be development, test, or production"):
        with TestClient(app):
            pass


@pytest.mark.parametrize("environment", ["development", "test"])
def test_mock_otp_allowed_in_local_environments(
    monkeypatch: pytest.MonkeyPatch, environment: str,
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://localhost/synthetic")
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENV", environment)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOCK_OTP", "true")
    monkeypatch.setenv("SMARTQUEUE_MOCK_OTP_CODE", MOCK_CODE)
    with TestClient(app) as client:
        assert client.get("/healthz").status_code == 200



def test_service_create_list_and_isolation(client: TestClient) -> None:
    owner = authenticate(client)
    outsider = authenticate(client)
    tenant = client.post("/api/v1/tenants", headers=owner, json=tenant_payload()).json()["id"]
    headers = owner | {"X-Tenant-ID": tenant}
    payload = {"name": "Consultation", "duration_min": 15, "capacity": 100}
    assert client.get("/api/v1/services", headers={"X-Tenant-ID": tenant}).status_code == 401
    created = client.post("/api/v1/services", headers=headers, json=payload)
    assert created.status_code == 201, created.text
    assert created.json()["active"] is True
    assert client.get("/api/v1/services", headers=headers).json()["items"] == [created.json()]
    other = outsider | {"X-Tenant-ID": tenant}
    assert client.get("/api/v1/services", headers=other).status_code == 404
    assert client.post("/api/v1/services", headers=other, json=payload).status_code == 404
    invalid = client.post("/api/v1/services", headers=headers, json=payload | {"capacity": 0})
    assert invalid.status_code == 422


def test_service_role_and_cursor_scope(client: TestClient) -> None:
    owner = authenticate(client)
    tenant = client.post("/api/v1/tenants", headers=owner, json=tenant_payload()).json()["id"]
    another = client.post("/api/v1/tenants", headers=owner, json=tenant_payload()).json()["id"]
    headers = owner | {"X-Tenant-ID": tenant}
    payload = {"name": "Consultation", "duration_min": 15, "capacity": 100}
    for _ in range(2):
        assert client.post("/api/v1/services", headers=headers, json=payload).status_code == 201
    page = client.get("/api/v1/services", headers=headers, params={"limit": 1}).json()
    assert page["next_cursor"] is not None
    params = {"limit": 1, "cursor": page["next_cursor"]}
    second = client.get("/api/v1/services", headers=headers, params=params).json()
    assert second["next_cursor"] is None
    assert second["items"][0]["id"] != page["items"][0]["id"]
    assert client.get(
        "/api/v1/services", headers=owner | {"X-Tenant-ID": another}, params=params,
    ).status_code == 422
    with app.state.engine.begin() as connection:
        connection.execute(
            text("UPDATE tenant_memberships SET role = 'receptionist' WHERE tenant_id = :id"),
            {"id": UUID(tenant)},
        )
    assert client.get("/api/v1/services", headers=headers).status_code == 200
    assert client.post("/api/v1/services", headers=headers, json=payload).status_code == 403


def test_browser_cookie_session_restore_csrf_logout_and_roles(client: TestClient) -> None:
    web = {"Origin": "https://winterfell.test", "X-Winterfell-Web": "1"}
    challenge_id = challenge(client, identity())
    url = "/api/v1/auth/web/verify-otp"
    body = {"challenge_id": challenge_id, "code": MOCK_CODE}
    assert client.post(url, json=body).status_code == 403
    assert client.post(url, headers=web | {"Origin": "https://attacker.example"}, json=body).status_code == 403
    response = client.post(url, headers=web, json=body)
    assert response.status_code == 200, response.text
    data = response.json()
    assert "access_token" not in data and "token_type" not in data
    assert not data["can_use_operations"] and not data["can_use_queue"]
    cookie = response.headers["set-cookie"]
    for attribute in ("__Host-wf_session=", "HttpOnly", "Secure", "SameSite=strict", "Path=/"):
        assert attribute.lower() in cookie.lower()
    assert "domain=" not in cookie.lower()
    # TestClient uses http by default. Attach the issued secure cookie explicitly to
    # model an HTTPS browser request without changing the existing fixture origin.
    cookie_pair = cookie.split(";", 1)[0]
    headers = web | {"Cookie": cookie_pair, "X-Winterfell-Session": data["session_id"]}
    restored = client.get("/api/v1/auth/web/session", headers=headers)
    assert data["expires_at"].endswith("Z")
    assert restored.json() == data
    assert client.get("/api/v1/tenants", headers=headers).json()["items"] == []
    assert client.get("/api/v1/tenants", headers=headers | {"X-Winterfell-Session": str(uuid4())}).status_code == 401
    assert client.get("/api/v1/tenants", headers={"Cookie": cookie_pair}).status_code == 403
    assert client.post("/api/v1/auth/web/logout", headers=headers | {"Origin": "https://attacker.example"}).status_code == 403
    pending = client.post("/api/v1/business-applications", headers=headers, json=tenant_payload())
    assert pending.status_code == 201, pending.text
    assert pending.json()["status"] == "pending"
    assert client.get("/api/v1/services", headers=headers | {"X-Tenant-ID": pending.json()["id"]}).status_code == 404
    assert not client.get("/api/v1/auth/web/session", headers=headers).json()["can_use_operations"]
    own = client.get("/api/v1/auth/web/sessions", headers=headers).json()
    assert len(own) == 1 and own[0]["current"] and own[0]["session_id"] == data["session_id"]
    assert client.post(f"/api/v1/auth/web/sessions/{data['session_id']}/revoke", headers=headers).status_code == 409
    outsider_response = verify(client, challenge(client, identity()))
    outsider = {"Authorization": f"Bearer {outsider_response.json()['access_token']}"}
    with app.state.engine.connect() as connection:
        outsider_id = connection.execute(text("SELECT id FROM access_sessions WHERE user_id = :user_id"),
                                         {"user_id": UUID(outsider_response.json()["user_id"])}).scalar_one()
    assert client.post(f"/api/v1/auth/web/sessions/{outsider_id}/revoke", headers=headers).status_code == 200
    assert client.get("/api/v1/tenants", headers=outsider).status_code == 200
    tenant = client.post("/api/v1/tenants", headers=headers, json=tenant_payload())
    assert tenant.status_code == 201, tenant.text
    assert client.get("/api/v1/auth/web/session", headers=headers).json()["can_use_operations"]
    with app.state.engine.begin() as connection:
        connection.execute(text("UPDATE tenant_memberships SET status = 'inactive' WHERE tenant_id = :id"),
                           {"id": UUID(tenant.json()["id"])})
    assert not client.get("/api/v1/auth/web/session", headers=headers).json()["can_use_queue"]
    assert client.post("/api/v1/auth/web/logout", headers=headers | {"X-Winterfell-Session": str(uuid4())}).status_code == 409
    assert client.post("/api/v1/auth/web/logout", headers=headers).status_code == 200
    assert client.get("/api/v1/auth/web/session", headers=headers).status_code == 401
