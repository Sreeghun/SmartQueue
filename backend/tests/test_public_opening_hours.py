"""Public opening times are explicit profile metadata, not booking rules."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import Tenant
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def test_publish_clear_and_preserve_hours_without_changing_slots(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, _ = setup(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=4, minute=0)
    slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": start.isoformat(), "published": True,
    })
    assert slot.status_code == 201, slot.text
    write = "/api/v1/businesses/profile"
    public = f"/api/v1/businesses/{owner['X-Tenant-ID']}/profile"
    monday = {"weekday": 0, "opens_at": "09:00", "closes_at": "17:30"}
    afternoon = {"weekday": 0, "opens_at": "18:00", "closes_at": "20:00"}
    friday = {"weekday": 4, "opens_at": "11:00", "closes_at": "16:30"}
    profile = {"description": "Synthetic example", "locality": "Demo neighbourhood"}
    assert c.get(public).json()["opening_hours"] == []
    assert c.post(write, json=profile | {"opening_hours": [monday]}).status_code == 401
    assert c.post(write, headers=other | {"X-Tenant-ID": owner["X-Tenant-ID"]},
                  json=profile | {"opening_hours": [monday]}).status_code == 404

    reply = c.post(write, headers=owner, json=profile | {"opening_hours": [friday, afternoon, monday]})
    assert reply.status_code == 200, reply.text
    assert reply.json()["opening_hours"] == [monday, afternoon, friday]
    published = c.get(public).json()
    assert published["timezone"] == "Asia/Kolkata"
    assert published["opening_hours"] == [monday, afternoon, friday]
    assert c.get(f"/api/v1/businesses/{other['X-Tenant-ID']}/profile").json()["opening_hours"] == []
    assert c.post(write, headers=owner, json=profile | {"description": "New description"}).status_code == 200
    assert c.get(public).json()["opening_hours"] == [monday, afternoon, friday]
    rows = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"]}).json()
    assert any(row["id"] == slot.json()["id"] and row["available"] for row in rows)

    for bad in (None, [monday, monday],
                [monday, afternoon | {"opens_at": "16:00"}],
                [monday, afternoon, afternoon | {"opens_at": "21:00", "closes_at": "22:00"}], [monday | {"weekday": "0"}], [monday | {"weekday": True}],
                [monday | {"opens_at": "9:00"}], [monday | {"closes_at": "24:00"}],
                [monday | {"closes_at": "09:00"}], [monday | {"staff_id": "private"}]):
        assert c.post(write, headers=owner, json=profile | {"opening_hours": bad}).status_code == 422
    assert c.get(public).json()["opening_hours"] == [monday, afternoon, friday]
    assert c.post(write, headers=owner, json=profile | {"opening_hours": []}).status_code == 200
    assert c.get(public).json()["opening_hours"] == []
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(update(Tenant).where(Tenant.id == UUID(owner["X-Tenant-ID"])).values(status="suspended"))
    assert c.get(public).status_code == 404


def test_role_without_profile_permissions_cannot_publish_hours(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    identifier = f"hours+{uuid4().hex}@example.com"
    invite = c.post("/api/v1/staff/invitations", headers=owner, json={
        "channel": "email", "identifier": identifier, "role": "receptionist",
    })
    assert invite.status_code == 201, invite.text
    challenge = c.post("/api/v1/auth/register", json={"channel": "email", "identifier": identifier})
    session = c.post("/api/v1/auth/verify-otp", json={"challenge_id": challenge.json()["challenge_id"], "code": "640625"})
    receptionist = {"Authorization": "Bearer " + session.json()["access_token"], "X-Tenant-ID": owner["X-Tenant-ID"]}
    accepted = c.post(f"/api/v1/account/invitations/{invite.json()['id']}/accept", headers=receptionist)
    assert accepted.status_code == 200, accepted.text
    assert c.post("/api/v1/businesses/profile", headers=receptionist,
                  json={"description": "", "locality": "", "opening_hours": []}).status_code == 403
    assert c.post("/api/v1/businesses/profile", headers=login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]},
                  json={"description": "", "locality": "", "opening_hours": []}).status_code == 404


def test_overnight_hours_are_explicitly_next_day_without_overlap(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    profile = {"locality": "", "description": ""}
    sunday = {"weekday": 6, "opens_at": "22:00", "closes_at": "02:00"}
    monday = {"weekday": 0, "opens_at": "02:00", "closes_at": "05:00"}
    write = "/api/v1/businesses/profile"
    public = f"/api/v1/businesses/{owner['X-Tenant-ID']}/profile"
    accepted = c.post(write, headers=owner, json=profile | {"opening_hours": [sunday, monday]})
    assert accepted.status_code == 200, accepted.text
    assert c.get(public).json()["opening_hours"] == [monday, sunday]
    for invalid in (
        [sunday, monday | {"opens_at": "01:59"}],
        [sunday | {"weekday": 1}, monday | {"weekday": 2, "opens_at": "01:00"}],
        [sunday, sunday | {"opens_at": "23:00"}],
        [sunday | {"closes_at": "22:00"}],
    ):
        assert c.post(write, headers=owner, json=profile | {"opening_hours": invalid}).status_code == 422
        assert c.get(public).json()["opening_hours"] == [monday, sunday]


def test_branch_hours_edit_does_not_cancel_confirmed_visit_or_existing_hold(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join, _slot
    from test_customer_reschedule import book, key
    from test_locations import _branch
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, waiting, neighbor = (login(c) for _ in range(3))
    center, other = [_branch(c, owner, label) for label in ("Affected profile", "Independent branch")]
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    first = fields | {"branch_id": center["id"]}
    separate = fields | professional(c, owner, "Independent provider") | {"branch_id": other["id"]}
    original = book(c, customer, _slot(c, owner, first, at))
    adjacent = book(c, neighbor, _slot(c, owner, separate, at))
    targeted = _slot(c, owner, first, at + timedelta(hours=1))
    _slot(c, owner, first, at + timedelta(hours=2))  # Keep a public catalog entry after the hold.
    _join(c, waiting, fields, at)
    issued = _issue(c, owner, targeted)
    assert issued.status_code == 201, issued.text
    hold = issued.json()
    new_hours = [{"weekday": at.weekday(), "opens_at": "13:00", "closes_at": "16:00"}]
    published = c.patch(f"/api/v1/branches/{center['id']}", headers=owner,
                        json={"expected_version": 1, "opening_hours": new_hours})
    assert published.status_code == 200, published.text
    branches = c.get(f"/api/v1/businesses/{owner['X-Tenant-ID']}/branches",
                     params={"name": center["name"]})
    assert branches.status_code == 200, branches.text
    assert branches.json()[0]["opening_hours"] == new_hours
    assert c.get(OFFERS, headers=waiting).json() == {"items": [hold]}
    bookings = "/api/v1/schedule/bookings"
    assert c.get(bookings, headers=waiting).json() == []
    accepted = c.post(f"{OFFERS}/{hold['id']}/accept", headers=key(waiting), json={"expected_version": hold["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == targeted, accepted.text
    assert c.get(bookings, headers=customer).json() == [original]
    assert c.get(bookings, headers=neighbor).json() == [adjacent]
