from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import AppointmentOffer, AppointmentWaitlist
from test_appointment_offers import STAFF, OFFERS, _issue, _join, _slot
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_preview_private_read_only_fifo_expiry_and_stale_issue(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    other, _ = setup(c, timezone="UTC")
    receptionist = _member(c, owner, "receptionist")
    manager = _member(c, owner, "manager")
    counter = _member(c, owner, "counter_staff")
    first, second = login(c), login(c)
    start = datetime.now(UTC) + timedelta(hours=3)
    slot = _slot(c, owner, ids, start)
    path = STAFF + "/preview"

    def preview(actor: dict[str, str]):
        return c.get(path, headers=actor, params={"slot_id": slot})

    assert preview({}).status_code == 401
    assert preview(other).status_code == 404
    assert preview(counter).status_code == 403
    assert preview(first | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    empty = preview(owner)
    assert "no-store" in empty.headers["cache-control"]
    assert empty.json() == {"status": "empty", "expired_offers": 0,
                                     "other_closed_offers": 0, "history_capped": False}
    a, b = _join(c, first, ids, start), _join(c, second, ids, start)
    # Force a creation-time tie and verify the existing UUID tie-break remains authoritative.
    with Session(c.app.state.engine) as db:
        db.execute(update(AppointmentWaitlist).where(AppointmentWaitlist.id.in_([UUID(a["id"]), UUID(b["id"])]))
                   .values(created_at=datetime.now(UTC)))
        db.commit()
    earliest, later = (first, second) if UUID(a["id"]) < UUID(b["id"]) else (second, first)
    for actor in (owner, manager, receptionist):
        assert preview(actor).json()["status"] == "eligible"
    with Session(c.app.state.engine) as db:
        assert db.scalar(select(AppointmentOffer.id).where(AppointmentOffer.slot_id == UUID(slot))) is None
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: _issue(c, owner, slot), range(2)))
    assert sorted(r.status_code for r in results) == [201, 409]
    offer = next(r.json() for r in results if r.status_code == 201)
    assert c.get(OFFERS, headers=earliest).json()["items"] == [offer]
    assert preview(owner).json()["status"] == "unavailable"
    with Session(c.app.state.engine) as db:
        db.execute(update(AppointmentOffer).where(AppointmentOffer.id == UUID(offer["id"]))
                   .values(created_at=datetime.now(UTC) - timedelta(minutes=16),
                           expires_at=datetime.now(UTC) - timedelta(seconds=1)))
        db.commit()
    assert preview(owner).json() == {"status": "eligible", "expired_offers": 1,
                                     "other_closed_offers": 0, "history_capped": False}
    reissued = _issue(c, owner, slot)
    assert reissued.status_code == 201, reissued.text
    assert c.get(OFFERS, headers=later).json()["items"] == [reissued.json()]
    for actor in (first, second):
        assert c.get("/api/v1/schedule/bookings", headers=actor).json() == []
