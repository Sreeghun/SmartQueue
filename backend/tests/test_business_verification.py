"""Synthetic owner-verification intake checks with the real API and PostgreSQL."""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.business_verification import verification_requests, verification_reviewers, verification_test_decisions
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

            owner, owner_id = auth()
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
            review_path = "/api/v1/platform/business-verification/pending"
            reviewer, reviewer_id = auth()
            assert client.get(review_path, headers=reviewer).status_code == 404
            monkeypatch.setenv("SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST", "true")
            assert client.get(review_path).status_code == 401
            for unauthorized in (headers, other, reviewer):
                assert client.get(review_path, headers=unauthorized).status_code == 403
            with engine.begin() as conn:
                conn.execute(sa.insert(verification_reviewers), [
                    {"user_id": reviewer_id}, {"user_id": owner_id}, {"user_id": outsider_id},
                ])
                # Put this run ahead of existing synthetic requests.
                earliest = conn.scalar(sa.select(sa.func.min(verification_requests.c.submitted_at)))
                assert earliest is not None
                conn.execute(sa.update(verification_requests).where(
                    verification_requests.c.tenant_id == tenant,
                ).values(submitted_at=earliest - timedelta(days=1)))
            available = client.get(review_path, headers={**reviewer, "X-Tenant-ID": str(uuid4())})
            assert available.status_code == 200 and "no-store" in available.headers["Cache-Control"]
            first_row = available.json()[0]
            assert first_row["tenant_id"] == tenant
            assert set(first_row) == {"tenant_id", "submitted_at", "business_name", "business_slug", "business_category"}
            for affiliated in (headers, other):
                blocked = client.get(review_path, headers=affiliated)
                assert blocked.status_code == 200
                assert tenant not in {row["tenant_id"] for row in blocked.json()}
            # A requester stays excluded even after leaving the tenant.
            with engine.begin() as conn:
                conn.execute(sa.update(Membership).where(
                    Membership.tenant_id == tenant, Membership.user_id == owner_id,
                ).values(status="inactive"))
            assert tenant not in {row["tenant_id"] for row in client.get(review_path, headers=owner).json()}
            with engine.begin() as conn:
                # Seed more than a page, including one older suspended tenant.
                batch = [uuid4() for _ in range(52)]
                conn.execute(sa.insert(Tenant), [
                    {"id": synthetic, "slug": f"qa-{synthetic}", "name": "Synthetic candidate",
                     "category": "salon", "timezone": "UTC", "status": "suspended" if index == 0 else "active"}
                    for index, synthetic in enumerate(batch)
                ])
                conn.execute(sa.insert(verification_requests), [
                    {"tenant_id": synthetic, "requested_by": owner_id, "business_name": "Synthetic candidate",
                     "business_slug": f"qa-{synthetic}", "business_category": "salon",
                     "submitted_at": earliest - timedelta(days=2) + timedelta(seconds=index)}
                    for index, synthetic in enumerate(batch)
                ])
            try:
                page = client.get(review_path, headers=reviewer)
                assert page.status_code == 200
                assert [row["tenant_id"] for row in page.json()] == [str(synthetic) for synthetic in batch[1:51]]
            finally:
                with engine.begin() as conn:
                    conn.execute(sa.delete(verification_requests).where(verification_requests.c.tenant_id.in_(batch)))
                    conn.execute(sa.delete(Tenant).where(Tenant.id.in_(batch)))

            with engine.begin() as conn:
                conn.execute(sa.delete(verification_reviewers).where(
                    verification_reviewers.c.user_id == reviewer_id,
                ))
            assert client.get(review_path, headers=reviewer).status_code == 403
            # An accidentally retained flag cannot enable the route outside test.
            monkeypatch.setenv("SMARTQUEUE_ENV", "production")
            assert client.get(review_path, headers=reviewer).status_code == 404

    finally:
        engine.dispose()


def test_decisions_are_private_scoped_and_final(monkeypatch: pytest.MonkeyPatch) -> None:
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
        "SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST": "false",
    }.items():
        monkeypatch.setenv(key, value)

    platform = "/api/v1/platform/business-verification"
    result_path = "/api/v1/business-verification/test-result"
    evidence_path = "/api/v1/business-verification/test-evidence"
    synthetic = {"registry_reference": "TEST-ABC12345"}
    approve = {"decision": "approved", "reason": "details_confirmed"}
    reject = {"decision": "rejected", "reason": "insufficient_evidence"}
    engine = sa.create_engine(url, hide_parameters=True)
    try:
        with TestClient(app, base_url="https://winterfell.test") as client:
            def auth() -> tuple[dict[str, str], str]:
                challenge = client.post("/api/v1/auth/register", json={
                    "channel": "email", "identifier": f"decision-{uuid4()}@example.com",
                })
                assert challenge.status_code == 202
                login = client.post("/api/v1/auth/verify-otp", json={
                    "challenge_id": challenge.json()["challenge_id"], "code": "654123",
                })
                assert login.status_code == 200
                info = login.json()
                return {"Authorization": "Bearer " + info["access_token"]}, info["user_id"]

            def business(owner: dict[str, str], *, submit: bool = True) -> tuple[str, dict[str, str]]:
                created = client.post("/api/v1/tenants", headers={**owner, "Idempotency-Key": str(uuid4())}, json={
                    "slug": f"qa-{uuid4()}", "name": "Synthetic test decision", "category": "salon", "timezone": "UTC",
                })
                assert created.status_code == 201
                tenant_id = created.json()["id"]
                scoped = {**owner, "X-Tenant-ID": tenant_id}
                if submit:
                    assert client.post(PATH, headers=scoped, json={"attested": True}).status_code == 200
                return tenant_id, scoped

            def route(tenant_id: str) -> str:
                return f"{platform}/requests/{tenant_id}/decision"

            owner, owner_id = auth()
            unrelated, _ = auth()
            member, member_id = auth()
            reader_one, reader_one_id = auth()
            reader_two, reader_two_id = auth()
            tenant, scoped_owner = business(owner)
            other_tenant, other_owner = business(unrelated)
            unsubmitted, _ = business(owner, submit=False)
            suspended, _ = business(owner)
            assert client.post(route(tenant), headers=reader_one, json=approve).status_code == 404
            assert client.get(result_path, headers=scoped_owner).status_code == 404
            assert client.post(evidence_path, headers=scoped_owner, json=synthetic).status_code == 404
            monkeypatch.setenv("SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST", "true")
            assert client.post(route(tenant), json=approve).status_code == 401
            assert client.post(route(tenant), headers=reader_one, json=approve).status_code == 403
            assert client.get(result_path, headers=scoped_owner).json() == {"result": None}
            assert client.get(result_path, headers={**unrelated, "X-Tenant-ID": tenant}).status_code == 404
            with engine.begin() as conn:
                conn.execute(sa.insert(verification_reviewers), [
                    {"user_id": reviewer_id} for reviewer_id in (reader_one_id, reader_two_id, owner_id, member_id)
                ])
                conn.execute(sa.insert(Membership).values(
                    tenant_id=tenant, user_id=member_id, role="manager", status="active",
                ))
                conn.execute(sa.update(Tenant).where(Tenant.id == suspended).values(status="suspended"))

            assert client.post(route(tenant), headers=member, json=approve).status_code == 404
            assert client.get(result_path, headers={**member, "X-Tenant-ID": tenant}).status_code == 403
            assert client.post(route(tenant), headers=owner, json=approve).status_code == 404
            with engine.begin() as conn:
                conn.execute(sa.update(Membership).where(
                    Membership.tenant_id == tenant, Membership.user_id == owner_id,
                ).values(status="inactive"))
            assert client.post(route(tenant), headers=owner, json=approve).status_code == 404
            with engine.begin() as conn:
                conn.execute(sa.update(Membership).where(
                    Membership.tenant_id == tenant, Membership.user_id == owner_id,
                ).values(status="active"))
            for unavailable in (unsubmitted, suspended, str(uuid4())):
                assert client.post(route(unavailable), headers=reader_one, json=approve).status_code == 404
            for invalid in ({**approve, "notes": "not allowed"}, {**approve, "reason": "insufficient_evidence"}):
                assert client.post(route(tenant), headers=reader_one, json=invalid).status_code == 422

            reviewer_evidence = f"{platform}/requests/{tenant}/evidence"
            assert client.get(reviewer_evidence, headers=unrelated).status_code == 403
            assert client.get(reviewer_evidence, headers=member).status_code == 404
            assert client.get(reviewer_evidence, headers=owner).status_code == 404
            assert client.get(reviewer_evidence, headers=reader_one).json() == {"evidence": None}

            # Revoking tenant staff access cannot erase the conflict of interest.
            with engine.begin() as conn:
                conn.execute(sa.update(Membership).where(
                    Membership.tenant_id == tenant, Membership.user_id == member_id,
                ).values(status="inactive"))
            pending_for_former_staff = client.get(f"{platform}/pending", headers=member)
            assert pending_for_former_staff.status_code == 200
            assert tenant not in {item["tenant_id"] for item in pending_for_former_staff.json()}
            assert client.get(reviewer_evidence, headers=member).status_code == 404
            assert client.post(route(tenant), headers=member, json=approve).status_code == 404
            assert client.post(route(tenant), headers=member, json=reject).status_code == 404
            assert client.get(result_path, headers=scoped_owner).json() == {"result": None}
            with engine.begin() as conn:
                conn.execute(sa.update(Membership).where(
                    Membership.tenant_id == tenant, Membership.user_id == member_id,
                ).values(status="active"))
            unavailable_owner = {**owner, "X-Tenant-ID": unsubmitted}
            assert client.post(evidence_path, headers=unavailable_owner, json=synthetic).status_code == 404
            assert client.post(evidence_path, headers={**member, "X-Tenant-ID": tenant}, json=synthetic).status_code == 403
            assert client.post(evidence_path, headers={**unrelated, "X-Tenant-ID": tenant}, json=synthetic).status_code == 404
            for invalid in ({"registry_reference": "https://x.invalid"}, {**synthetic, "file": "not allowed"}):
                assert client.post(evidence_path, headers=scoped_owner, json=invalid).status_code == 422
            no_evidence = client.post(route(tenant), headers=reader_one, json=approve)
            assert (no_evidence.status_code, no_evidence.json()["code"]) == (409, "EVIDENCE_REQUIRED")
            evidence = client.post(evidence_path, headers=scoped_owner, json=synthetic)
            assert evidence.status_code == 200 and "no-store" in evidence.headers["Cache-Control"]
            proof = evidence.json()
            assert set(proof) == {"registry_reference", "submitted_at"}
            assert client.post(evidence_path, headers=scoped_owner, json=synthetic).json() == proof
            different = client.post(evidence_path, headers=scoped_owner, json={"registry_reference": "TEST-DIFF1234"})
            assert (different.status_code, different.json()["code"]) == (409, "EVIDENCE_ALREADY_SUBMITTED")
            assert client.get(evidence_path, headers=scoped_owner).json() == {"evidence": proof}
            assert client.get(reviewer_evidence, headers=reader_one).json() == {"evidence": proof}
            other_evidence = client.post(evidence_path, headers=other_owner, json=synthetic).json()

            pending = client.get(f"{platform}/pending", headers=reader_one)
            assert tenant in {row["tenant_id"] for row in pending.json()}
            gate = Barrier(2)

            def decide(pair: tuple[dict[str, str], dict[str, str]]) -> tuple[dict[str, str], dict[str, str], int, dict]:
                reviewer, payload = pair
                gate.wait(timeout=10)
                res = client.post(route(tenant), headers=reviewer, json=payload)
                if res.status_code == 200:
                    assert "no-store" in res.headers["Cache-Control"]
                return reviewer, payload, res.status_code, res.json()

            with ThreadPoolExecutor(max_workers=2) as pool:
                responses = list(pool.map(decide, ((reader_one, approve), (reader_two, reject))))
            assert sorted(row[2] for row in responses) == [200, 409]
            winner, payload, _, receipt = next(row for row in responses if row[2] == 200)
            assert set(receipt) == {"decision", "reason", "decided_at"}
            assert client.post(route(tenant), headers=winner, json=payload).json() == receipt
            assert client.post(route(tenant), headers=winner, json=reject if payload == approve else approve).status_code == 409
            owner_result = client.get(result_path, headers=scoped_owner)
            assert owner_result.json() == {"result": receipt}
            assert "no-store" in owner_result.headers["Cache-Control"]
            assert client.get(result_path, headers=other_owner).json() == {"result": None}
            assert client.get(evidence_path, headers=other_owner).json() == {"evidence": other_evidence}
            assert tenant not in {row["tenant_id"] for row in client.get(f"{platform}/pending", headers=reader_one).json()}
            assert client.get(reviewer_evidence, headers=reader_one).status_code == 404
            assert client.post(evidence_path, headers=scoped_owner, json=synthetic).json() == proof
            # Exercise the other outcome too, irrespective of who won the race.
            second = client.post(route(other_tenant), headers=reader_one, json=reject if payload == approve else approve)
            assert second.status_code == 200
            assert client.get(result_path, headers=other_owner).json() == {"result": second.json()}
            assert client.get(PATH, headers=scoped_owner).json()["status"] == "requested"
            with engine.begin() as conn:
                assert conn.scalar(sa.select(Tenant.status).where(Tenant.id == tenant)) == "active"
                assert conn.scalar(sa.select(sa.func.count()).select_from(verification_test_decisions).where(
                    verification_test_decisions.c.tenant_id == tenant,
                )) == 1
                conn.execute(sa.delete(verification_reviewers).where(
                    verification_reviewers.c.user_id.in_([reader_one_id, reader_two_id]),
                ))
            assert client.post(route(tenant), headers=winner, json=payload).status_code == 403

            # A historical decision (including approval) is not a workspace grant.
            approved_tenant = tenant if payload == approve else other_tenant
            approved_owner = scoped_owner if payload == approve else other_owner
            unaffected_owner = other_owner if payload == approve else scoped_owner
            unaffected_receipt = second.json() if payload == approve else receipt
            with engine.begin() as conn:
                conn.execute(sa.update(Tenant).where(Tenant.id == approved_tenant).values(status="suspended"))
            for private_route in ("/api/v1/services", PATH, result_path, evidence_path):
                assert client.get(private_route, headers=approved_owner).status_code == 404
            assert client.get("/api/v1/services", headers=unaffected_owner).status_code == 200
            assert client.get(result_path, headers=unaffected_owner).json() == {"result": unaffected_receipt}
            with engine.connect() as conn:
                assert conn.scalar(sa.select(verification_test_decisions.c.decision).where(
                    verification_test_decisions.c.tenant_id == approved_tenant,
                )) == "approved"

            monkeypatch.setenv("SMARTQUEUE_ENV", "production")
            assert client.post(route(tenant), headers=winner, json=payload).status_code == 404
            assert client.get(result_path, headers=scoped_owner).status_code == 404
            assert client.get(evidence_path, headers=scoped_owner).status_code == 404
            assert client.get(reviewer_evidence, headers=reader_one).status_code == 404
    finally:
        engine.dispose()
