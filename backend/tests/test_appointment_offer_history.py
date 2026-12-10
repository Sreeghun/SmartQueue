"""Disposable PostgreSQL checks for bounded and private terminal offer history."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import appointment_offers
from app.main import session_user
from app.models import AppointmentOffer

from test_appointment_offers import OFFERS, STAFF, _issue, _join, _slot
from test_locations import _branch
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
HISTORY = f"{STAFF}/history"


def test_terminal_offer_history_is_scoped_bounded_and_read_only(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    foreign, _ = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    receptionist = _member(c, owner, "receptionist")
    counter = _member(c, owner, "counter_staff")
    first, second, third, fourth = (login(c) for _ in range(4))
    start = datetime.now(UTC) + timedelta(days=1)
    branch = _branch(c, owner, "Synthetic history branch")
    slot = _slot(c, owner, ids | {"branch_id": branch["id"]}, start)
    for customer in (first, second, third, fourth):
        _join(c, customer, ids, start)
    issued = c.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": slot, "auto_reoffer": True})
    assert issued.status_code == 201, issued.text
    offer = issued.json()
    assert c.get(HISTORY, headers=owner).json() == {"items": [], "has_more": False}
    declined = c.patch(f"{OFFERS}/{offer['id']}/decline", headers=first, json={"expected_version": 1})
    assert declined.status_code == 200, declined.text
    with Session(c.app.state.engine) as db, db.begin():
        actor = session_user(db, c.app.state.secret, owner["Authorization"].removeprefix("Bearer "))
        assert actor is not None
        successor = appointment_offers.stage_appointment_reoffer(
            db, UUID(owner["X-Tenant-ID"]), actor, UUID(offer["id"]))
        assert successor is not None
    expected = {
        "offer_id": offer["id"], "service": offer["service"], "branch_name": branch["name"],
        "starts_at": offer["starts_at"], "expires_at": offer["expires_at"],
        "status": "declined", "replacement_status": "offered",
    }
    for staff in (owner, manager, receptionist):
        response = c.get(HISTORY, headers=staff)
        assert response.status_code == 200, response.text
        assert "no-store" in response.headers["Cache-Control"]
        assert response.json() == {"items": [expected], "has_more": False}
    assert c.get(HISTORY).status_code == 401
    assert c.get(HISTORY, headers=counter).status_code == 403
    assert c.get(HISTORY, headers=first | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    assert c.get(HISTORY, headers=foreign).json() == {"items": [], "has_more": False}
    for query in ("limit=0", "limit=51", "offset=-1", "offset=1001"):
        assert c.get(f"{HISTORY}?{query}", headers=owner).status_code == 422
    assert c.patch(f"{STAFF}/{successor}/withdraw", headers=owner,
                   json={"expected_version": 1}).status_code == 200
    new_issue = _issue(c, owner, slot)
    assert new_issue.status_code == 201, new_issue.text
    accepted_offer = new_issue.json()
    accepted = c.post(f"{OFFERS}/{accepted_offer['id']}/accept",
                      headers=third | {"Idempotency-Key": uuid4().hex}, json={"expected_version": 1})
    assert accepted.status_code == 201, accepted.text
    expired_slot = _slot(c, owner, ids, start + timedelta(hours=1))
    expiring = _issue(c, owner, expired_slot)
    assert expiring.status_code == 201, expiring.text
    expiring_offer = expiring.json()
    expiry = datetime.fromisoformat(expiring_offer["expires_at"])

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return expiry.astimezone(tz)

    monkeypatch.setattr(appointment_offers, "datetime", Clock)
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    page = c.get(f"{HISTORY}?limit=2", headers=owner).json()
    assert page["has_more"] is True
    assert [(i["offer_id"], i["status"]) for i in page["items"]] == [
        (expiring_offer["id"], "expired"), (accepted_offer["id"], "accepted"),
    ]
    assert page["items"][0]["branch_name"] is None
    page = c.get(f"{HISTORY}?limit=2&offset=2", headers=owner).json()
    assert page["has_more"] is False
    revoked, declined_item = page["items"]
    assert revoked["offer_id"] == str(successor) and revoked["status"] == "revoked"
    assert declined_item == expected | {"replacement_status": "revoked"}
    assert c.get(f"{HISTORY}?offset=4", headers=owner).json() == {"items": [], "has_more": False}
    with Session(c.app.state.engine) as db:
        row = db.get(AppointmentOffer, UUID(expiring_offer["id"]))
        assert row is not None and row.status == "offered" and row.version == 1
    assert c.get("/api/v1/staff/audit", headers=owner).json() == audit
