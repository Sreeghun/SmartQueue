"""Test-only numeric rating moderation through FastAPI and loopback PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import Membership, RatingModerationEvent, RatingTestReviewer, ScheduleBooking, VerifiedRating
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
PATH = "/api/v1/platform/rating-moderation"


def test_independent_review_can_hide_and_restore_without_destroying_rating(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    author, reviewer = login(c), login(c)
    tenant = UUID(owner["X-Tenant-ID"])
    public = f"/api/v1/businesses/{tenant}/profile"
    slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": (datetime.now(UTC) + timedelta(days=1)).isoformat(), "published": True,
    })
    assert slot.status_code == 201, slot.text
    booking = c.post("/api/v1/schedule/bookings", headers=author | {"Idempotency-Key": uuid4().hex},
                     json={"slot_id": slot.json()["id"]})
    assert booking.status_code == 201, booking.text
    booking_id = UUID(booking.json()["id"])
    engine = c.app.state.engine
    with Session(engine) as db, db.begin():
        db.execute(update(ScheduleBooking).where(ScheduleBooking.id == booking_id).values(status="completed"))
    author_path = f"/api/v1/account/ratings/{booking_id}"
    assert c.post(author_path, headers=author, json={"stars": 1}).status_code == 200
    assert c.get(public).json()["rating"] == 1

    other_owner, other_ids = setup(c)
    other_public = f"/api/v1/businesses/{other_owner['X-Tenant-ID']}/profile"

    def add_visible_rating(staff, fields, start_offset, stars):
        patron = login(c)
        fresh_slot = c.post("/api/v1/schedule/slots", headers=staff, json=fields | {
            "starts_at": (datetime.now(UTC) + timedelta(days=start_offset)).isoformat(), "published": True,
        })
        assert fresh_slot.status_code == 201, fresh_slot.text
        booking = c.post("/api/v1/schedule/bookings", headers=patron | {"Idempotency-Key": uuid4().hex},
                         json={"slot_id": fresh_slot.json()["id"]})
        assert booking.status_code == 201, booking.text
        booked_id = UUID(booking.json()["id"])
        with Session(engine) as db, db.begin():
            db.execute(update(ScheduleBooking).where(ScheduleBooking.id == booked_id).values(status="completed"))
        assert c.post(f"/api/v1/account/ratings/{booked_id}", headers=patron, json={"stars": stars}).status_code == 200

    def summary(path: str) -> tuple[float | None, int]:
        profile = c.get(path)
        assert profile.status_code == 200, profile.text
        data = profile.json()
        return data["rating"], data["rating_count"]

    add_visible_rating(owner, ids, 2, 5)
    add_visible_rating(other_owner, other_ids, 1, 4)
    assert summary(public) == (3, 2)
    assert summary(other_public) == (4, 1)

    # Both tenants have future availability; only visible ratings decide
    # whether each belongs in the same public filtered catalog.
    locality = "Moderation fixture " + uuid4().hex
    start = datetime.now(UTC) + timedelta(days=3)
    ids_by_tenant = {}
    for offset, (staff, fields) in enumerate(((owner, ids), (other_owner, other_ids))):
        profile = c.post("/api/v1/businesses/profile", headers=staff, json={
            "description": "", "locality": locality,
        })
        assert profile.status_code == 200, profile.text
        upcoming = c.post("/api/v1/schedule/slots", headers=staff, json=fields | {
            "starts_at": (start + timedelta(hours=offset)).isoformat(), "published": True,
        })
        assert upcoming.status_code == 201, upcoming.text
        ids_by_tenant[staff["X-Tenant-ID"]] = upcoming.json()["id"]

    def catalog() -> list[str]:
        response = c.get("/api/v1/schedule/catalog", params={
            "locality": locality, "from_time": start.isoformat(),
            "min_rating": 4, "one_per_business": "true", "limit": 2,
        })
        assert response.status_code == 200, response.text
        return [item["id"] for item in response.json()]

    local_slot = ids_by_tenant[owner["X-Tenant-ID"]]
    neighboring_slot = ids_by_tenant[other_owner["X-Tenant-ID"]]
    assert catalog() == [neighboring_slot]

    with Session(engine) as db, db.begin():
        row = db.get(VerifiedRating, booking_id)
        assert row is not None
        ref = row.review_ref
        author_id = db.scalar(select(ScheduleBooking.customer_id).where(ScheduleBooking.id == booking_id))
        owner_id = db.scalar(select(Membership.user_id).where(Membership.tenant_id == tenant, Membership.role == "owner"))
        assert author_id is not None and owner_id is not None
        db.add_all([RatingTestReviewer(user_id=owner_id), RatingTestReviewer(user_id=author_id)])

    assert c.get(PATH, headers=reviewer).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_RATING_MODERATION_TEST", "true")
    assert c.get(PATH, headers=reviewer).status_code == 403
    reviewer_session = c.post("/api/v1/tenants", headers=reviewer, json={
        "name": "Independent reviewer test workspace", "slug": f"qa-{uuid4().hex}", "category": "salon",
    })
    assert reviewer_session.status_code == 201, reviewer_session.text
    with Session(engine) as db, db.begin():
        reviewer_id = db.scalar(select(Membership.user_id).where(
            Membership.tenant_id == UUID(reviewer_session.json()["id"]), Membership.role == "owner",
        ))
        assert reviewer_id is not None
        db.add(RatingTestReviewer(user_id=reviewer_id))

    path = f"{PATH}/{ref}/decision"
    hide = {"hidden": True, "reason": "integrity_issue", "expected_version": 1}
    for actor in (owner, author):
        listed = c.get(PATH, headers=actor)
        assert listed.status_code == 200, listed.text
        assert all(r["review_ref"] != str(ref) for r in listed.json())
        assert c.post(path, headers=actor, json=hide).status_code == 404

    listed = c.get(PATH, headers=reviewer)
    assert listed.status_code == 200 and "no-store" in listed.headers["cache-control"], listed.text
    safe = next(r for r in listed.json() if r["review_ref"] == str(ref))
    assert safe == {"review_ref": str(ref), "business": "Synthetic salon",
                    "stars": 1, "hidden": False, "review_version": 1}
    assert c.post(path, headers=reviewer, json=hide | {"reason": "restored_after_review"}).status_code == 422

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted(pool.map(lambda _: c.post(path, headers=reviewer, json=hide).status_code, range(2)))
    assert statuses == [200, 409]
    assert summary(public) == (5, 1)
    assert summary(other_public) == (4, 1)
    assert catalog() == [local_slot, neighboring_slot]
    assert c.get(author_path, headers=author).json() == {"stars": 1}

    assert c.post(author_path, headers=author, json={"stars": 2}).status_code == 200
    assert summary(public) == (5, 1)
    assert catalog() == [local_slot, neighboring_slot]
    restore = {"hidden": False, "reason": "restored_after_review", "expected_version": 2}
    assert c.post(path, headers=reviewer, json=restore).status_code == 409
    restored = c.post(path, headers=reviewer, json=restore | {"expected_version": 3})
    assert restored.status_code == 200 and restored.json()["review_version"] == 4, restored.text
    assert summary(public) == (3.5, 2)
    assert summary(other_public) == (4, 1)
    assert catalog() == [neighboring_slot]
    with Session(engine) as db:
        events = list(db.scalars(select(RatingModerationEvent).where(
            RatingModerationEvent.review_ref == ref,
        ).order_by(RatingModerationEvent.version)))
        assert [(row.version, row.hidden, row.actor_id, row.reason) for row in events] == [
            (2, True, reviewer_id, "integrity_issue"), (4, False, reviewer_id, "restored_after_review"),
        ]
