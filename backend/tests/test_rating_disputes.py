"""Private rating dispute acceptance on isolated PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import Membership, RatingTestReviewer, ScheduleBooking
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_service_modes import _member

schedule_client = schedule_fixture
STAFF = "/api/v1/staff/rating-disputes"
REVIEW = "/api/v1/platform/rating-disputes"


def test_report_is_private_idempotent_and_only_independent_review_can_hide(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    outsider, _ = setup(c)
    independent, _ = setup(c)
    desk = _member(c, owner, "receptionist")
    customer = login(c)
    tenant = owner["X-Tenant-ID"]
    profile = f"/api/v1/businesses/{tenant}/profile"
    slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": (datetime.now(UTC) + timedelta(days=1)).isoformat(), "published": True,
    })
    assert slot.status_code == 201, slot.text
    booked = c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": slot.json()["id"]})
    assert booked.status_code == 201, booked.text
    booking_id = UUID(booked.json()["id"])
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(update(ScheduleBooking).where(ScheduleBooking.id == booking_id).values(status="completed"))
        for business in (owner, independent):
            principal = db.scalar(select(Membership.user_id).where(Membership.role == "owner",
                                  Membership.tenant_id == UUID(business["X-Tenant-ID"])))
            assert principal is not None
            db.add(RatingTestReviewer(user_id=principal))
        author_id = db.scalar(select(ScheduleBooking.customer_id).where(ScheduleBooking.id == booking_id))
        assert author_id is not None
        db.add(RatingTestReviewer(user_id=author_id))
    rate = f"/api/v1/account/ratings/{booking_id}"
    assert c.post(rate, headers=customer, json={"stars": 2}).status_code == 200
    assert c.get(STAFF + "/ratings", headers=owner).status_code == 404
    assert c.get(REVIEW, headers=independent).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_RATING_MODERATION_TEST", "true")

    rated = c.get(STAFF + "/ratings", headers=owner)
    assert rated.status_code == 200 and "no-store" in rated.headers["cache-control"], rated.text
    (item,) = rated.json()
    assert set(item) == {"review_ref","rating_version","stars"}
    assert item["stars"] == 2 and item["rating_version"] == 1
    ref = item["review_ref"]
    path, review_path = STAFF + "/" + ref, REVIEW + "/" + ref + "/decision"
    request = {"reason": "integrity_concern", "rating_version": 1}
    assert c.put(path, headers=outsider, json=request).status_code == 404
    assert c.put(path, headers=desk, json=request).status_code == 403
    assert c.put(path, headers=owner, json=request | {"details": "Not accepted by the API"}).status_code == 422
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: c.put(path, headers=owner, json=request), range(2)))
    assert [r.status_code for r in results] == [200, 200], [r.text for r in results]
    assert results[0].json() == results[1].json()
    report = results[0].json()
    assert set(report) == {"review_ref","rating_version","stars","reason","disposition","submitted_at"}
    assert report["disposition"] is None
    assert c.get(STAFF, headers=outsider).json() == []
    assert c.get(profile).json()["rating"] == 2
    first_audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "rating_dispute_filed" for row in first_audit) == 1
    decide = {"decision": "hide", "rating_version": 1}
    for conflicted in (owner,customer):
        assert all(row["review_ref"] != ref for row in c.get(REVIEW, headers=conflicted).json())
        assert c.put(review_path, headers=conflicted, json=decide).status_code == 404
    assert c.get(REVIEW, headers=outsider).status_code == 403
    pending = next(row for row in c.get(REVIEW, headers=independent).json() if row["review_ref"] == ref)
    assert pending == report | {"business": "Synthetic salon", "can_hide": True}

    assert c.post(rate, headers=customer, json={"stars": 3}).status_code == 200
    changed = c.put(review_path, headers=independent, json=decide)
    assert changed.status_code == 409 and changed.json()["code"] == "STALE_VERSION"
    assert c.get(profile).json()["rating"] == 3
    closed = c.put(review_path, headers=independent, json=decide | {"decision": "dismiss"})
    assert closed.status_code == 200 and closed.json()["disposition"] == "superseded"
    latest = c.put(path, headers=owner, json=request | {"rating_version": 2})
    assert latest.status_code == 200, latest.text
    assert c.get(profile).json()["rating"] == 3
    hidden = c.put(review_path, headers=independent, json=decide | {"rating_version": 2})
    assert hidden.status_code == 200 and hidden.json()["disposition"] == "hidden"
    assert c.put(review_path, headers=independent, json=decide | {"rating_version": 2}).json() == hidden.json()
    assert c.get(profile).json()["rating_count"] == 0
    assert c.get(rate, headers=customer).json() == {"stars": 3}
    assert {report["disposition"] for report in c.get(STAFF, headers=owner).json()} == {"superseded","hidden"}
