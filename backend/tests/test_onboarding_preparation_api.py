"""Disposable real-auth, two-database checks for the preparation snapshot."""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from time import monotonic, sleep
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, select, text, update
from sqlalchemy.engine import make_url

from app.main import app
from app.models import Membership, OtpChallenge, Tenant
from app.onboarding_preparation_draft import (
    DATABASE,
    DisposablePreparationDrafts,
    DraftScope,
    PreparationStep,
    bindings,
    drafts,
    metadata,
)


def test_preparation_snapshot_privacy_and_gate(monkeypatch):
    main_url = os.environ.get("TEST_DATABASE_URL")
    draft_url = os.environ.get("TEST_ONBOARDING_DRAFT_URL")
    if not main_url or not draft_url:
        pytest.skip("Requires two disposable test databases")
    for raw, expected in ((main_url, "smartqueue_test"), (draft_url, DATABASE)):
        url = make_url(raw)
        assert url.drivername == "postgresql+psycopg" and url.host == "127.0.0.1"
        assert url.port == 55541 and url.database == expected and not url.query
    flag = "SMARTQUEUE_ENABLE_ONBOARDING_DRAFT_TEST"
    dsn = "SMARTQUEUE_ONBOARDING_DRAFT_TEST_DATABASE_URL"
    for key, value in {
        "DATABASE_URL": main_url, "SMARTQUEUE_ENV": "test",
        "SMARTQUEUE_SECRET": "synthetic_test_key_not_for_application_usage",
        "SMARTQUEUE_ENABLE_MOCK_OTP": "true", "SMARTQUEUE_MOCK_OTP_CODE": "654123",
        dsn: draft_url,
    }.items():
        monkeypatch.setenv(key, value)

    main_engine = create_engine(main_url, hide_parameters=True)
    draft_engine = create_engine(draft_url, hide_parameters=True)
    try:
        with TestClient(app, base_url="https://winterfell.test") as client:
            def auth():
                identifier = f"draft-{uuid4()}@example.com"
                challenge = client.post("/api/v1/auth/register", json={
                    "channel": "email", "identifier": identifier,
                })
                assert challenge.status_code == 202
                signed = client.post("/api/v1/auth/verify-otp", json={
                    "challenge_id": challenge.json()["challenge_id"], "code": "654123",
                })
                assert signed.status_code == 200
                return UUID(challenge.json()["challenge_id"]), identifier, UUID(signed.json()["user_id"]), {
                    "Authorization": "Bearer " + signed.json()["access_token"],
                }

            owner_challenge, owner_identifier, owner_id, owner = auth()
            _, _, other_id, other = auth()
            created = client.post("/api/v1/business-applications", headers=owner, json={
                "slug": f"test-{uuid4()}", "name": "Synthetic preparation studio",
                "category": "salon", "timezone": "UTC",
            })
            assert created.status_code == 201
            application_id = UUID(created.json()["id"])
            path = f"/api/v1/business-applications/{application_id}/preparation-draft"
            body = {"expected_revision": 1, "completed_steps": ["services"]}
            assert client.get(path, headers=owner).status_code == 404
            assert client.put(path, headers=owner, json=body).status_code == 404
            monkeypatch.setenv(flag, "true")
            assert client.get(path).status_code == 401
            # The fresh isolated runner also exercises the unprovisioned database.
            if not inspect(draft_engine).has_table(bindings.name):
                not_ready = client.get(path, headers=owner)
                assert not_ready.status_code == 503
                assert not_ready.headers["Cache-Control"] == "private, no-store"
                assert not_ready.json()["code"] == "DATABASE_UNAVAILABLE"
                assert not_ready.json()["message"] == "Database operation unavailable."
                failed_save = client.put(path, headers=owner, json=body)
                assert failed_save.status_code == 503
                assert failed_save.headers["Cache-Control"] == "private, no-store"
                assert failed_save.json()["message"] == "Database operation unavailable."
            metadata.create_all(draft_engine)
            assert client.get(path, headers=owner).status_code == 404
            scope = DraftScope(owner_id, application_id)
            with draft_engine.begin() as conn:
                conn.execute(bindings.insert().values(account_id=owner_id, request_id=application_id))
            assert client.get(path, headers=owner).status_code == 404
            repo = DisposablePreparationDrafts(draft_engine)
            assert repo.read(scope) is None
            assert client.put(path, headers=owner, json=body).status_code == 404
            assert repo.read(scope) is None
            assert repo.open(scope) is not None
            assert repo.save(scope, expected_revision=1, completed_steps=(PreparationStep.SERVICES,)) is not None
            existing = client.get(path, headers=owner)
            assert existing.status_code == 200
            assert existing.headers["Cache-Control"] == "private, no-store"
            assert existing.json() == {"application_id": str(application_id), "revision": 2,
                                       "completed_steps": ["services"]}

            browser = {"X-Winterfell-Web": "1", "Origin": "https://winterfell.test"}
            # Model a later login without waiting out the real resend interval.
            with main_engine.begin() as conn:
                conn.execute(update(OtpChallenge).where(OtpChallenge.id == owner_challenge).values(
                    created_at=datetime.now(UTC) - timedelta(seconds=31),
                ))
            challenge = client.post("/api/v1/auth/login", json={
                "channel": "email", "identifier": owner_identifier,
            })
            assert challenge.status_code == 202
            signed = client.post("/api/v1/auth/web/verify-otp", headers=browser, json={
                "challenge_id": challenge.json()["challenge_id"], "code": "654123",
            })
            assert signed.status_code == 200
            assert client.get(path, headers=browser).status_code == 401
            browser["X-Winterfell-Session"] = signed.json()["session_id"]
            assert client.get(path, headers=browser).json() == existing.json()
            assert client.get(path, headers={**browser, "Origin": "https://invalid.example"}).status_code == 403

            body["expected_revision"] = 2
            missing_reference = {k: v for k, v in browser.items() if k != "X-Winterfell-Session"}
            assert client.put(path, headers=missing_reference, json=body).status_code == 401
            bad_origin = {**browser, "Origin": "https://invalid.example"}
            assert client.put(path, headers=bad_origin, json=body).status_code == 403
            assert client.put(path, headers={k: v for k, v in browser.items() if k != "Origin"},
                              json=body).status_code == 403

            for revision in ("2", True, 2.0, 0, (2**53 - 1), 2**53):
                assert client.put(path, headers=browser, json={**body, "expected_revision": revision}).status_code == 422
            for steps in (["bank_details"], ["services", "services"], "services", [True], None):
                assert client.put(path, headers=browser, json={**body, "completed_steps": steps}).status_code == 422
            assert client.put(path, headers=browser, json={**body, "account_id": str(other_id)}).status_code == 422
            assert client.get(path, headers=browser).json() == existing.json()

            browser_save = client.put(path, headers=browser, json={
                **body, "completed_steps": ["staff_setup", "business_basics"],
            })
            assert browser_save.status_code == 200
            assert browser_save.headers["Cache-Control"] == "private, no-store"
            assert browser_save.json() == {"application_id": str(application_id), "revision": 3,
                                           "completed_steps": ["business_basics", "staff_setup"]}
            assert client.get(path, headers=browser).json() == browser_save.json()

            barrier = Barrier(2, timeout=10)

            def save(step):
                barrier.wait()
                response = client.put(path, headers=owner, json={"expected_revision": 3, "completed_steps": [step]})
                return step, response

            with ThreadPoolExecutor(max_workers=2) as pool:
                results = dict(pool.map(save, ("services", "operating_hours")))
            assert sorted(response.status_code for response in results.values()) == [200, 409]
            step, winner = next((step, response) for step, response in results.items() if response.status_code == 200)
            assert winner.json() == {"application_id": str(application_id), "revision": 4, "completed_steps": [step]}
            loser = next(response for response in results.values() if response.status_code == 409)
            assert loser.json()["code"] == "DRAFT_REVISION_CONFLICT"
            assert client.get(path, headers=owner).json() == winner.json()

            second = client.post("/api/v1/business-applications", headers=owner, json={
                "slug": f"test-{uuid4()}", "name": "Synthetic second preparation studio",
                "category": "spa", "timezone": "Asia/Kolkata",
            })
            assert second.status_code == 201, second.text
            second_id = UUID(second.json()["id"])
            second_path = f"/api/v1/business-applications/{second_id}/preparation-draft"
            second_scope = DraftScope(owner_id, second_id)
            with draft_engine.begin() as conn:
                conn.execute(bindings.insert().values(account_id=owner_id, request_id=second_id))
            assert repo.open(second_scope) is not None
            second_progress = client.put(second_path, headers=browser, json={
                "expected_revision": 1, "completed_steps": ["operating_hours"],
            })
            assert second_progress.status_code == 200, second_progress.text
            assert second_progress.json() == {"application_id": str(second_id), "revision": 2,
                                               "completed_steps": ["operating_hours"]}
            retained_steps = ["business_basics", step]
            stale = client.put(path, headers=browser, json={
                "expected_revision": 3, "completed_steps": retained_steps,
            })
            assert stale.status_code == 409 and stale.json()["code"] == "DRAFT_REVISION_CONFLICT"
            reread = client.get(path, headers=browser)
            assert reread.json() == winner.json()
            retry_body = {"expected_revision": reread.json()["revision"], "completed_steps": retained_steps}
            # Hold only the target draft binding in the disposable database.
            # A temporary lock timeout is not a revision conflict or a saved draft.
            with draft_engine.begin() as blocker:
                assert blocker.scalar(select(bindings.c.request_id).where(
                    bindings.c.request_id == application_id,
                ).with_for_update()) == application_id
                unavailable = client.put(path, headers=browser, json=retry_body)
                assert unavailable.status_code == 503
                assert unavailable.headers["Cache-Control"] == "private, no-store"
                assert unavailable.json()["code"] == "DATABASE_UNAVAILABLE"
                assert blocker.scalar(select(drafts.c.revision).where(
                    drafts.c.request_id == application_id,
                )) == reread.json()["revision"]
                assert client.get(second_path, headers=browser).json() == second_progress.json()
            assert client.get(path, headers=browser).json() == winner.json()
            recovered = client.put(path, headers=browser, json=retry_body)
            assert recovered.status_code == 200, recovered.text
            assert recovered.json() == {"application_id": str(application_id), "revision": 5,
                                        "completed_steps": retained_steps}
            assert client.get(path, headers=owner).json() == recovered.json()
            assert client.get(second_path, headers=browser).json() == second_progress.json()
            # Completing every checklist item is still preparation, not
            # verification, activation, or permission to operate the business.
            complete = client.put(path, headers=browser, json={
                "expected_revision": 5, "completed_steps": [step.value for step in PreparationStep],
            })
            assert complete.status_code == 200, complete.text
            assert complete.json() == {
                "application_id": str(application_id), "revision": 6,
                "completed_steps": [step.value for step in PreparationStep],
            }
            assert client.get(path, headers=owner).json() == complete.json()
            assert client.get(second_path, headers=browser).json() == second_progress.json()
            restored = client.get("/api/v1/auth/web/session", headers=browser)
            assert restored.status_code == 200, restored.text
            assert restored.json()["can_use_operations"] is False
            assert restored.json()["can_use_queue"] is False
            scoped_owner = owner | {"X-Tenant-ID": str(application_id)}
            assert client.get("/api/v1/services", headers=scoped_owner).status_code == 404
            blocked = client.post("/api/v1/services", headers=scoped_owner, json={
                "name": "Synthetic service", "duration_min": 30, "capacity": 1,
            })
            assert blocked.status_code == 404
            with main_engine.connect() as conn:
                assert conn.scalar(select(Tenant.status).where(Tenant.id == application_id)) == "pending"
            body["expected_revision"] = 6

            with main_engine.begin() as conn:
                conn.execute(Membership.__table__.insert().values(
                    user_id=other_id, tenant_id=application_id, status="active", role="manager",
                ))
            for denied in (
                client.get(path, headers=other),
                client.get(path.replace(str(application_id), str(uuid4())), headers=owner),
            ):
                assert denied.status_code == 404
                assert denied.headers["Cache-Control"] == "private, no-store"
                assert denied.json()["code"] == "RESOURCE_NOT_FOUND"
            assert client.put(path, headers=other, json=body).status_code == 404
            with main_engine.begin() as conn:
                conn.execute(update(Membership).where(Membership.user_id == owner_id).values(status="inactive"))
            assert client.get(path, headers=owner).status_code == 404
            with main_engine.begin() as conn:
                conn.execute(update(Membership).where(Membership.user_id == owner_id).values(status="active"))

            # A latest-revision save starts while a separate platform decision
            # holds the application row. It must recheck eligibility after that
            # decision commits, even though its initial snapshot saw pending.
            with ThreadPoolExecutor(max_workers=1) as pool:
                with main_engine.begin() as decision, main_engine.connect() as observer:
                    blocker_pid = decision.scalar(text("SELECT pg_backend_pid()"))
                    decision.execute(update(Tenant).where(Tenant.id == application_id).values(status="active"))
                    in_flight = pool.submit(client.put, path, headers=owner, json=body)
                    deadline = monotonic() + 5
                    while not observer.scalar(text("""
                        SELECT EXISTS (
                            SELECT 1 FROM pg_stat_activity
                            WHERE datname = current_database()
                              AND :blocker_pid = ANY(pg_blocking_pids(pid))
                        )
                    """), {"blocker_pid": blocker_pid}):
                        assert not in_flight.done(), "Save did not wait for the eligibility decision"
                        assert monotonic() < deadline, "Save never reached the application row lock"
                        sleep(0.01)
                rejected = in_flight.result(timeout=5)
            assert rejected.status_code == 404, rejected.text
            assert rejected.headers["Cache-Control"] == "private, no-store"
            assert rejected.json()["code"] == "RESOURCE_NOT_FOUND"
            preserved = repo.read(scope)
            assert preserved is not None and preserved.revision == 6
            assert preserved.completed_steps == tuple(PreparationStep)
            assert client.get(path, headers=owner).status_code == 404
            assert client.put(path, headers=owner, json=body).status_code == 404

            # Fixture-only activation represents a distinct platform decision,
            # not an action the preparation route can perform.
            second_update = client.put(second_path, headers=owner, json={
                "expected_revision": 2, "completed_steps": ["business_basics", "operating_hours"],
            })
            assert second_update.status_code == 200, second_update.text
            assert second_update.json() == {
                "application_id": str(second_id), "revision": 3,
                "completed_steps": ["business_basics", "operating_hours"],
            }
            assert client.get(second_path, headers=browser).json() == second_update.json()
            assert client.get("/api/v1/services", headers=scoped_owner).status_code == 200
            pending_scope = owner | {"X-Tenant-ID": str(second_id)}
            assert client.get("/api/v1/services", headers=pending_scope).status_code == 404
            with main_engine.begin() as conn:
                conn.execute(update(Tenant).where(Tenant.id == application_id).values(status="pending"))
            with draft_engine.begin() as conn:
                conn.execute(update(bindings).where(bindings.c.request_id == application_id).values(active=False))
            assert client.get(path, headers=owner).status_code == 404
            assert client.put(path, headers=owner, json=body).status_code == 404
            monkeypatch.setenv(dsn, main_url)
            assert client.get(path, headers=owner).status_code == 404
            assert client.put(path, headers=owner, json=body).status_code == 404
            monkeypatch.setenv(dsn, draft_url)
            monkeypatch.setenv("SMARTQUEUE_ENV", "production")
            assert client.get(path).status_code == 404
            assert client.put(path, headers=owner, json=body).status_code == 404
            with draft_engine.connect() as conn:
                assert conn.scalar(select(drafts.c.revision).where(drafts.c.request_id == application_id)) == 6
    finally:
        main_engine.dispose()
        draft_engine.dispose()
