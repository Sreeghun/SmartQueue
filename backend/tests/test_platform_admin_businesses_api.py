"""Local PostgreSQL onboarding-list acceptance through authenticated API calls."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.business_verification import verification_requests, verification_reviewers, verification_test_decisions
from app.models import Tenant
from app.platform_admin_businesses_api import PATH
from app.platform_admin_overview_api import PATH as OVERVIEW
from test_platform_admin_overview_api import account_id
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_local_businesses_requires_distinct_onboarding_grant(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    reviewer, statistics, onboarding = login(c), login(c), login(c)
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(verification_reviewers.insert().values(user_id=account_id(c, reviewer)))
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_OVERVIEW_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_OVERVIEW_TEST_ACCOUNT_ID", str(account_id(c, statistics)))
    assert c.get(PATH, headers=onboarding).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_BUSINESSES_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_BUSINESSES_TEST_ACCOUNT_ID", str(account_id(c, onboarding)))
    assert c.get(PATH).status_code == 401
    for ungranted in (owner, reviewer, statistics):
        assert c.get(PATH, headers=ungranted).status_code == 403
    assert c.get(PATH, headers=onboarding).status_code == 200
    assert c.get(OVERVIEW, headers=onboarding).status_code == 403
    assert c.get(OVERVIEW, headers=statistics).status_code == 200
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(PATH, headers=onboarding).status_code == 404


def test_businesses_filters_and_tied_timestamps_page_without_exposing_identifiers(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    onboarding = login(c)
    onboarding_id = account_id(c, onboarding)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_BUSINESSES_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_BUSINESSES_TEST_ACCOUNT_ID", str(onboarding_id))
    prefix = uuid4().hex
    created = datetime.now(UTC)
    expected = {}
    for stage in ("verified", "pending", "pending", "rejected", "notSubmitted"):
        owner = login(c)
        owner_id = account_id(c, owner)
        name = f"{prefix} {len(expected)}"
        result = c.post("/api/v1/business-applications", headers=owner, json={
            "name": name, "slug": f"qa-{uuid4().hex}", "category": "salon",
        })
        assert result.status_code == 201, result.text
        tenant_id = UUID(result.json()["id"])
        expected[name] = (stage, tenant_id)
        with Session(c.app.state.engine) as db, db.begin():
            tenant = db.get(Tenant, tenant_id)
            assert tenant is not None
            tenant.created_at = created
            if stage != "notSubmitted":
                db.execute(verification_requests.insert().values(
                    tenant_id=tenant_id, requested_by=owner_id, business_name=tenant.name,
                    business_slug=tenant.slug, business_category=tenant.category,
                ))
            if stage in ("verified", "rejected"):
                db.execute(verification_test_decisions.insert().values(
                    tenant_id=tenant_id, reviewed_by=onboarding_id,
                    decision="approved" if stage == "verified" else "rejected",
                    reason="details_confirmed" if stage == "verified" else "details_mismatch",
                ))

    assert c.get(PATH, headers=onboarding, params={"status": "unknown"}).status_code == 422
    assert c.get(PATH, headers=onboarding, params={"limit": 51}).status_code == 422
    for stage in ("verified", "pending", "rejected", "notSubmitted"):
        response = c.get(PATH, headers=onboarding, params={"status": stage})
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "private, no-store"
        data = response.json()
        assert set(data) == {"items", "nextCursor"}
        assert all(row["verification"] == stage for row in data["items"])
        observed = [row for row in data["items"] if row["name"].startswith(prefix)]
        assert {row["name"] for row in observed} == {name for name, facts in expected.items() if facts[0] == stage}
        for row in observed:
            assert set(row) == {"name", "category", "registeredAt", "verification"}
            assert datetime.fromisoformat(row["registeredAt"]) == created
            assert row["registeredAt"].endswith("Z")

    params = {"status": "pending", "limit": 1}
    first = c.get(PATH, headers=onboarding, params=params).json()
    assert first["nextCursor"] is not None
    second = c.get(PATH, headers=onboarding, params=params | {"cursor": first["nextCursor"]}).json()
    actual_order = [first["items"][0]["name"], second["items"][0]["name"]]
    assert actual_order == [name for name, facts in sorted(
        expected.items(), key=lambda item: item[1][1], reverse=True,
    ) if facts[0] == "pending"]
    for invalid in ({"status": "verified", "cursor": first["nextCursor"]}, {"cursor": "bad"}):
        bad = c.get(PATH, headers=onboarding, params=invalid)
        assert (bad.status_code, bad.json()["code"]) == (422, "INVALID_CURSOR")
    current_holder = login(c)
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_BUSINESSES_TEST_ACCOUNT_ID", str(account_id(c, current_holder)))
    mismatched = c.get(PATH, headers=current_holder, params=params | {"cursor": first["nextCursor"]})
    assert (mismatched.status_code, mismatched.json()["code"]) == (422, "INVALID_CURSOR")


def test_review_decisions_update_directory_filters_without_changing_workspace_access(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    directory, reviewer = login(c), login(c)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_BUSINESSES_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_BUSINESSES_TEST_ACCOUNT_ID", str(account_id(c, directory)))
    monkeypatch.setenv("SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST", "true")
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(verification_reviewers.insert().values(user_id=account_id(c, reviewer)))

    prefix = f"QA {uuid4().hex}"
    applications = {}
    for outcome in ("verified", "rejected", "pending"):
        owner = login(c)
        name = f"{prefix} {outcome}"
        tenant = c.post("/api/v1/tenants", headers=owner, json={
            "name": name, "slug": f"qa-{uuid4().hex}", "category": "salon", "timezone": "UTC",
        })
        assert tenant.status_code == 201, tenant.text
        tenant_id = tenant.json()["id"]
        owner |= {"X-Tenant-ID": tenant_id}
        root = "/api/v1/business-verification"
        requested = c.post(f"{root}/request", headers=owner, json={"attested": True})
        assert requested.status_code == 200, requested.text
        evidence = c.post(f"{root}/test-evidence", headers=owner, json={"registry_reference": "TEST-ABC12345"})
        assert evidence.status_code == 200, evidence.text
        applications[outcome] = (name, tenant_id, owner, requested.json())

    def names(stage: str) -> set[str]:
        response = c.get(PATH, headers=directory, params={"status": stage, "limit": 50})
        assert response.status_code == 200, response.text
        return {row["name"] for row in response.json()["items"] if row["name"].startswith(prefix)}

    assert names("pending") == {app[0] for app in applications.values()}
    assert not names("verified") and not names("rejected")
    for outcome, decision, reason in (
        ("verified", "approved", "details_confirmed"),
        ("rejected", "rejected", "details_mismatch"),
    ):
        name, tenant_id, owner, original_request = applications[outcome]
        receipt = c.post(f"/api/v1/platform/business-verification/requests/{tenant_id}/decision",
                         headers=reviewer, json={"decision": decision, "reason": reason})
        assert receipt.status_code == 200, receipt.text
        assert names(outcome) == {name}
        assert name not in names("pending")
        assert c.get(f"{root}/test-result", headers=owner).json() == {"result": receipt.json()}
        assert c.get(f"{root}/request", headers=owner).json() == original_request

    assert names("pending") == {applications["pending"][0]}
    assert c.get(f"{root}/test-result", headers=applications["pending"][2]).json() == {"result": None}
    for _, _, owner, _ in applications.values():
        assert c.get("/api/v1/services", headers=owner).status_code == 200
