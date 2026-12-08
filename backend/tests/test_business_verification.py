"""Synthetic owner-verification intake checks with the real API and PostgreSQL."""

import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.business_verification import verification_requests
from app.main import app
from app.models import Membership, Tenant, WorkspaceAudit

PATH = "/api/v1/business-verification/request"


def test_verification_is_owner_scoped_and_does_not_approve(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    raw = os.environ.get("MFA_TEST_DATABASE_URL")
    if not raw:
        pytest.skip("Requires the isolated local security PostgreSQL test database")
    url = sa.engine.make_url(raw)
    assert url.drivername == "postgresql+psycopg"
    assert url.host == "127.0.0.1" and url.port == 55463 and not url.query
    assert url.database == "winterfell_privileged_mfa_test"
    for key, value in {
        "DATABASE_URL": raw, "SMARTQUEUE_ENV": "test",
        "SMARTQUEUE_SECRET": "synthetic_test_key_not_for_application_usage",
        "SMARTQUEUE_ENABLE_MOCK_OTP": "true", "SMARTQUEUE_MOCK_OTP_CODE": "654123",
    }.items():
        monkeypatch.setenv(key, value)
    engine = sa.create_engine(url, hide_parameters=True)
    try:
        with TestClient(app, base_url="https://winterfell.test") as client:
            def auth() -> tuple[dict[str, str], str]:
                started = client.post("/api/v1/auth/register", json={
                    "channel": "email", "identifier": f"verify-{uuid4()}@example.com",
                })
                assert started.status_code == 202
                login = client.post("/api/v1/auth/verify-otp", json={
                    "challenge_id": started.json()["challenge_id"], "code": "654123",
                })
                assert login.status_code == 200
                info = login.json()
                return {"Authorization": "Bearer " + info["access_token"]}, info["user_id"]

            owner, _ = auth()
            outsider, outsider_id = auth()
            created = client.post("/api/v1/tenants", headers={
                **owner, "Idempotency-Key": str(uuid4()),
            }, json={"slug": f"qa-{uuid4()}", "name": "Synthetic verification studio",
                     "category": "salon", "timezone": "UTC"})
            assert created.status_code == 201
            tenant = created.json()["id"]
            headers = {**owner, "X-Tenant-ID": tenant}
            other = {**outsider, "X-Tenant-ID": tenant}
            assert client.get(PATH, headers=other).status_code == 404
            with engine.begin() as conn:
                conn.execute(sa.insert(Membership).values(
                    tenant_id=tenant, user_id=outsider_id, role="manager", status="active",
                ))
            assert client.post(PATH, headers=other, json={"attested": True}).status_code == 403
            before = client.get(PATH, headers=headers)
            assert before.json() == {"status": "not_requested", "submitted_at": None}
            assert "no-store" in before.headers["Cache-Control"]
            assert client.post(PATH, headers=headers, json={"attested": True, "status": "approved"}).status_code == 422
            assert client.post(PATH, headers=headers, json={"attested": False}).status_code == 422

            def submit(_: int) -> dict[str, str]:
                res = client.post(PATH, headers=headers, json={"attested": True})
                assert res.status_code == 200 and "no-store" in res.headers["Cache-Control"]
                return res.json()

            with ThreadPoolExecutor(max_workers=2) as pool:
                first, second = pool.map(submit, range(2))
            assert first == second == client.get(PATH, headers=headers).json()
            assert first["status"] == "requested" and first["submitted_at"]
            with engine.connect() as conn:
                assert conn.scalar(sa.select(Tenant.status).where(Tenant.id == tenant)) == "active"
                assert conn.scalar(sa.select(verification_requests.c.business_name).where(
                    verification_requests.c.tenant_id == tenant,
                )) == "Synthetic verification studio"
                assert conn.scalar(sa.select(sa.func.count()).select_from(WorkspaceAudit).where(
                    WorkspaceAudit.tenant_id == tenant, WorkspaceAudit.action == "business_verification_requested",
                )) == 1
    finally:
        engine.dispose()
