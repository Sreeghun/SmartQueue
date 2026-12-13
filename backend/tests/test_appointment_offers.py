"""Integration checks against an isolated real PostgreSQL appointment offer ledger."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import appointment_offers
from app.main import ApiError, session_user
from app.models import AppointmentOffer, ScheduleSlot

from test_locations import _branch, _resource
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
WAITLIST = "/api/v1/appointment-waitlist"
OFFERS = WAITLIST + "/offers"
STAFF = WAITLIST + "/staff/offers"


def _slot(c: TestClient, actor: dict, ids: dict, start: datetime, *, published=True, allocation="appointment") -> str:
    result = c.post("/api/v1/schedule/slots", headers=actor, json=ids | {
        "starts_at": start.isoformat(), "allocation": allocation, "published": published, "buffer_min": 0,
    })
    assert result.status_code == 201, result.text
    return result.json()["id"]


def _join(c: TestClient, actor: dict, ids: dict, start: datetime) -> dict:
    result = c.post(WAITLIST, headers=actor, json={"service_id": ids["service_id"], "day": start.date().isoformat()})
    assert result.status_code == 201, result.text
    return result.json()


def _issue(c: TestClient, actor: dict, slot: str, key: str | None = None):
    return c.post(STAFF, headers=actor | {"Idempotency-Key": key or str(uuid4())}, json={"slot_id": slot})


def test_staff_fifo_is_concurrent_private_and_never_books(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    other, _ = setup(c, timezone="UTC")
    receptionist = _member(c, owner, "receptionist")
    counter = _member(c, owner, "counter_staff")
    first, next_customer = login(c), login(c)
    crosstenant = login(c)
    now = datetime.now(UTC)
    start = now + timedelta(hours=2)
    branch = _branch(c, owner, "Synthetic appointment location")
    resource = _resource(c, owner, branch["id"], "Private equipment")
    slot = _slot(c, owner, ids | {"branch_id": branch["id"], "resource_id": resource["id"]}, start)
    another = _slot(c, owner, ids, start + timedelta(hours=1), published=False)
    walk_in = _slot(c, owner, ids, start + timedelta(hours=2), published=False, allocation="walk_in")
    assert c.get(OFFERS).status_code == 401
    assert _issue(c, other, slot).status_code == 404
    assert _issue(c, counter, slot).status_code == 403
    assert _issue(c, owner, another).json()["code"] == "SLOT_UNAVAILABLE"
    assert _issue(c, owner, walk_in).json()["code"] == "SLOT_UNAVAILABLE"
    assert _issue(c, owner, slot).json()["code"] == "WAITLIST_NO_ELIGIBLE_ENTRY"
    _join(c, first, ids, start)
    _join(c, next_customer, ids, start)
    key = str(uuid4())

    with ThreadPoolExecutor(max_workers=3) as pool:
        replies = list(pool.map(lambda _: _issue(c, receptionist, slot, key), range(3)))
    assert [r.status_code for r in replies] == [201] * 3
    offer = replies[0].json()
    assert all(r.json() == offer for r in replies)
    assert set(offer) == {"id", "slot_id", "service_id", "business", "service", "starts_at", "timezone",
                          "expires_at", "status", "version", "branch_name"}
    assert offer["branch_name"] == branch["name"]
    assert offer["status"] == "offered" and offer["slot_id"] == slot
    assert datetime.fromisoformat(offer["expires_at"]) < start
    assert _issue(c, receptionist, another, key).json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert _issue(c, owner, slot).json()["code"] == "SLOT_UNAVAILABLE"
    assert c.get(OFFERS, headers=first).json() == {"items": [offer]}
    assert c.get(OFFERS, headers=next_customer).json() == {"items": []}
    assert c.get(OFFERS, headers=crosstenant).json() == {"items": []}
    assert c.get("/api/v1/schedule/bookings", headers=first).json() == []
    path = f"{OFFERS}/{offer['id']}/decline"
    assert c.patch(path, headers=owner, json={"expected_version": 1}).status_code == 404
    assert c.patch(path, headers=next_customer, json={"expected_version": 1}).status_code == 404
    assert c.patch(path, headers=first, json={"expected_version": 7}).json()["code"] == "STALE_VERSION"
    declined = c.patch(path, headers=first, json={"expected_version": 1})
    assert declined.status_code == 200 and declined.json() == offer | {"status": "declined", "version": 2}
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert not any(r["action"] == "appointment_offer_declined" for r in audit)
    subsequent = _issue(c, owner, slot)
    assert subsequent.status_code == 201, subsequent.text
    assert c.get(OFFERS, headers=next_customer).json() == {"items": [subsequent.json()]}
    assert c.get(OFFERS, headers=first).json() == {"items": [declined.json()]}


def test_expired_holds_release_before_cleanup_and_reissue_with_server_deadline(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    first, next_customer = login(c), login(c)
    now = datetime.now(UTC)
    start = now + timedelta(hours=2)
    near = now + timedelta(minutes=5)
    slot = _slot(c, owner, ids, start)
    near_slot = _slot(c, owner, ids, near)
    close = login(c)
    _join(c, close, ids, near)
    # If the dates happen to coincide, let the earliest entry take the near slot.
    near_offer = _issue(c, owner, near_slot)
    assert near_offer.status_code == 201, near_offer.text
    assert datetime.fromisoformat(near_offer.json()["expires_at"]) == near
    _join(c, first, ids, start)
    _join(c, next_customer, ids, start)

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = now
    monkeypatch.setattr(appointment_offers, "datetime", Clock)
    initial = _issue(c, owner, slot)
    assert initial.status_code == 201, initial.text
    offer = initial.json()
    expires = now + timedelta(minutes=15)
    assert datetime.fromisoformat(offer["expires_at"]) == expires

    def held(at: datetime, exclude: UUID | None = None) -> bool:
        with Session(c.app.state.engine) as db:
            return db.scalar(select(ScheduleSlot.id).where(ScheduleSlot.id == UUID(slot),
                appointment_offers.live_offer_for_slot(at, exclude_offer_id=exclude))) is not None

    assert held(expires - timedelta(microseconds=1))
    assert not held(now, UUID(offer["id"]))
    assert not held(expires)
    Clock.stamp = expires
    assert c.get(OFFERS, headers=first).json()["items"][0]["status"] == "expired"
    decline = c.patch(f"{OFFERS}/{offer['id']}/decline", headers=first, json={"expected_version": 1})
    assert decline.status_code == 409 and decline.json()["code"] == "OFFER_EXPIRED"
    reissued = _issue(c, owner, slot)
    assert reissued.status_code == 201, reissued.text
    active = [entry for actor in (close, next_customer) for entry in c.get(OFFERS, headers=actor).json()["items"]
              if entry["slot_id"] == slot and entry["status"] == "offered"]
    assert active == [reissued.json()]
    assert c.get(OFFERS, headers=first).json()["items"][0]["status"] == "expired"


def test_staff_offer_status_is_private_read_only_and_uses_server_time(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    foreign, _ = setup(c, timezone="UTC")
    receptionist = _member(c, owner, "receptionist")
    manager = _member(c, owner, "manager")
    counter = _member(c, owner, "counter_staff")
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=1)
    slot = _slot(c, owner, ids, start)
    _join(c, customer, ids, start)
    issued = _issue(c, receptionist, slot)
    assert issued.status_code == 201
    offer = issued.json()
    offer_id = UUID(offer["id"])
    path = f"{STAFF}/{offer_id}/status"
    assert c.get(STAFF).status_code == 401
    assert c.get(STAFF, headers=counter).status_code == 403
    assert c.get(STAFF, headers=customer | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    assert c.get(STAFF, headers=foreign).json() == {"items": [], "capped": False}
    for reviewer in (owner, manager, receptionist):
        recovery = c.get(STAFF, headers=reviewer)
        assert recovery.status_code == 200
        assert "no-store" in recovery.headers["Cache-Control"]
        assert recovery.json() == {"items": [offer | {"auto_reoffer": False}], "capped": False}
    assert c.get(path).status_code == 401
    assert c.get(path, headers=counter).status_code == 403
    tenant = {"X-Tenant-ID": owner["X-Tenant-ID"]}
    assert c.get(path, headers=customer | tenant).status_code == 404
    denied = c.get(path, headers=foreign)
    missing = c.get(f"{STAFF}/{uuid4()}/status", headers=foreign)
    assert denied.status_code == missing.status_code == 404
    assert denied.json()["code"] == missing.json()["code"] == "RESOURCE_NOT_FOUND"
    assert denied.json()["message"] == missing.json()["message"]
    assert c.get(f"{STAFF}/invalid/status", headers=owner).status_code == 422

    expiry = datetime.fromisoformat(offer["expires_at"])

    class Clock(datetime):
        stamp = expiry - timedelta(microseconds=1)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(appointment_offers, "datetime", Clock)
    for staff in (owner, manager, receptionist):
        status = c.get(path, headers=staff)
        assert status.status_code == 200
        assert "no-store" in status.headers["Cache-Control"]
        assert status.json() == {"status": "offered"}

    audit_before = c.get("/api/v1/staff/audit", headers=owner).json()
    Clock.stamp = expiry
    assert c.get(STAFF, headers=owner).json() == {"items": [], "capped": False}
    expired_withdrawal = c.patch(f"{STAFF}/{offer_id}/withdraw", headers=owner, json={"expected_version": 1})
    assert expired_withdrawal.status_code == 409 and expired_withdrawal.json()["code"] == "OFFER_NOT_ACTIVE"
    assert c.get(path, headers=owner).json() == {"status": "expired"}
    assert c.get(path, headers=owner).json() == {"status": "expired"}
    with Session(c.app.state.engine) as db:
        row = db.get(AppointmentOffer, offer_id)
        assert row is not None and row.status == "offered" and row.version == 1
    assert c.get("/api/v1/staff/audit", headers=owner).json() == audit_before
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == []

    # Persisted outcomes take precedence over elapsed deadlines.
    for terminal in ("declined", "revoked", "expired", "offered"):
        with Session(c.app.state.engine) as db:
            row = db.get(AppointmentOffer, offer_id)
            assert row is not None
            row.status = terminal
            db.commit()
        expected = "expired" if terminal == "offered" else terminal
        assert c.get(path, headers=owner).json() == {"status": expected}
    Clock.stamp = expiry - timedelta(seconds=1)
    booked = c.post(f"{OFFERS}/{offer_id}/accept", headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"expected_version": 1})
    assert booked.status_code == 201, booked.text
    Clock.stamp = expiry + timedelta(seconds=1)
    assert c.get(path, headers=owner).json() == {"status": "accepted"}


@pytest.mark.parametrize("outcome", ["declined", "expired", "revoked", "unopted"])
def test_worker_reoffer_is_scoped_and_replay_safe(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, outcome: str,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    foreign, _ = setup(c, timezone="UTC")
    reception = _member(c, owner, "receptionist")
    manager = _member(c, owner, "manager")
    first, second, third = (login(c) for _ in range(3))
    start = datetime.now(UTC) + timedelta(days=1)
    slot = _slot(c, owner, ids, start)
    for customer in (first, second, third):
        _join(c, customer, ids, start)
    key = uuid4().hex
    opts = {"slot_id": slot, "auto_reoffer": True}
    assert c.post(STAFF, headers=reception | {"Idempotency-Key": key}, json=opts).status_code == 403
    assert c.post(STAFF, headers=owner | {"Idempotency-Key": key},
                  json=opts | {"auto_reoffer": "true"}).status_code == 422
    request = {"slot_id": slot} if outcome == "unopted" else opts
    issued = c.post(STAFF, headers=owner | {"Idempotency-Key": key}, json=request)
    assert issued.status_code == 201, issued.text
    assert c.post(STAFF, headers=owner | {"Idempotency-Key": key}, json=request).json() == issued.json()
    conflict = c.post(STAFF, headers=owner | {"Idempotency-Key": key},
                      json=opts | {"auto_reoffer": outcome == "unopted"})
    assert conflict.status_code == 409 and conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    offer = issued.json()
    prior_id = UUID(offer["id"])

    def run(staff: dict) -> UUID | None:
        with Session(c.app.state.engine) as db, db.begin():
            actor = session_user(db, c.app.state.secret, staff["Authorization"].removeprefix("Bearer "))
            assert actor is not None
            return appointment_offers.stage_appointment_reoffer(db, UUID(staff["X-Tenant-ID"]), actor, prior_id)

    assert run(foreign) is None
    with pytest.raises(ApiError) as denied:
        run(reception)
    assert denied.value.status == 403
    assert run(owner) is None

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.fromisoformat(offer["expires_at"]).astimezone(tz)

    if outcome in {"declined", "unopted"}:
        declined = c.patch(f"{OFFERS}/{prior_id}/decline", headers=first, json={"expected_version": 1})
        assert declined.status_code == 200, declined.text
    elif outcome == "expired":
        monkeypatch.setattr(appointment_offers, "datetime", Clock)
    else:
        with Session(c.app.state.engine) as db, db.begin():
            row = db.get(AppointmentOffer, prior_id)
            assert row is not None
            row.status = "revoked"

    assert run(manager) is None
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(run, [owner] * 3))
    if outcome in {"revoked", "unopted"}:
        assert results == [None] * 3
        assert c.get(OFFERS, headers=second).json() == {"items": []}
        return

    assert results[0] is not None and results == [results[0]] * 3
    replacement, = c.get(OFFERS, headers=second).json()["items"]
    assert replacement["id"] == str(results[0])
    assert replacement["slot_id"] == slot and replacement["status"] == "offered"
    with Session(c.app.state.engine) as db:
        row = db.get(AppointmentOffer, UUID(replacement["id"]))
        assert row is not None and row.auto_reoffer is False
    original, = c.get(OFFERS, headers=first).json()["items"]
    assert original["id"] == str(prior_id) and original["status"] == outcome
    assert c.get(OFFERS, headers=third).json() == {"items": []}
    assert c.get("/api/v1/schedule/bookings", headers=second).json() == []
    assert _issue(c, owner, slot).json()["code"] == "SLOT_UNAVAILABLE"


def test_periodic_reoffer_sweep_reuses_consent_and_stops_at_one(schedule_client: TestClient) -> None:
    from app.appointment_reoffer_worker import sweep_due_reoffers

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    unrelated_owner, _ = setup(c, timezone="UTC")
    first, second, third = (login(c) for _ in range(3))
    start = datetime.now(UTC) + timedelta(days=1)
    slot = _slot(c, owner, ids, start)
    for customer in (first, second, third):
        _join(c, customer, ids, start)
    issued = c.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": slot, "auto_reoffer": True})
    assert issued.status_code == 201, issued.text
    prior = issued.json()
    staff_status = f"{STAFF}/{prior['id']}/status"
    assert c.get(staff_status, headers=owner).json() == {"status": "offered"}
    assert c.get(staff_status, headers=unrelated_owner).status_code == 404
    assert c.get(staff_status).status_code == 401
    assert c.patch(f"{OFFERS}/{prior['id']}/decline", headers=first,
                   json={"expected_version": 1}).status_code == 200
    assert c.get(staff_status, headers=owner).json() == {"status": "declined", "replacement_status": None}
    # Scan just past the predecessor's preceding UUID: independent of unrelated
    # synthetic test tenants that may remain in the disposable database.
    cursor = UUID(int=UUID(prior["id"]).int - 1)
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda _: sweep_due_reoffers(c.app.state.engine, cursor), range(2)))
    replacement, = c.get(OFFERS, headers=second).json()["items"]
    assert replacement["slot_id"] == slot and replacement["status"] == "offered"
    offered = c.get(staff_status, headers=owner)
    assert offered.status_code == 200
    assert offered.json() == {"status": "declined", "replacement_status": "offered"}
    assert c.get("/api/v1/schedule/bookings", headers=second).json() == []
    assert c.patch(f"{OFFERS}/{replacement['id']}/decline", headers=second,
                   json={"expected_version": 1}).status_code == 200
    sweep_due_reoffers(c.app.state.engine, cursor)
    assert c.get(staff_status, headers=owner).json() == {"status": "declined", "replacement_status": "declined"}
    assert c.get(OFFERS, headers=third).json() == {"items": []}


def test_inactive_assignment_cannot_receive_waitlist_offer(schedule_client: TestClient) -> None:
    from app.models import BusinessResource

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=1)
    branch = _branch(c, owner, "Synthetic branch")
    resource = _resource(c, owner, branch["id"], "Synthetic resource")
    slot = _slot(c, owner, ids | {"branch_id": branch["id"], "resource_id": resource["id"]}, start)
    _join(c, customer, ids, start)
    # Simulate disruption in the disposable database; do not relax inventory guards.
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(BusinessResource, UUID(resource["id"]))
        assert row is not None
        row.active = False
    preview = c.get(STAFF + "/preview", headers=owner, params={"slot_id": slot})
    assert preview.status_code == 200 and preview.json()["status"] == "unavailable"
    rejected = _issue(c, owner, slot)
    assert rejected.status_code == 409 and rejected.json()["code"] == "SLOT_UNAVAILABLE"
    assert c.get(OFFERS, headers=customer).json() == {"items": []}


def test_manager_can_withdraw_only_live_scoped_hold_without_reoffer(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    other, _ = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    receptionist = _member(c, owner, "receptionist")
    first, second = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    slot = _slot(c, owner, ids, start)
    _join(c, first, ids, start)
    _join(c, second, ids, start)
    issued = c.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": slot, "auto_reoffer": True})
    assert issued.status_code == 201, issued.text
    offer = issued.json()
    path = f"{STAFF}/{offer['id']}/withdraw"
    expected = {"expected_version": offer["version"]}
    assert c.patch(path, json=expected).status_code == 401
    assert c.patch(path, headers=receptionist, json=expected).status_code == 403
    assert c.patch(path, headers=first | {"X-Tenant-ID": owner["X-Tenant-ID"]}, json=expected).status_code == 404
    assert c.patch(path, headers=other, json=expected).status_code == 404
    assert c.patch(path, headers=manager, json={"expected_version": 999}).json()["code"] == "STALE_VERSION"
    result = c.patch(path, headers=manager, json=expected)
    assert result.status_code == 200 and result.json() == {"status": "revoked"}
    assert c.get(STAFF, headers=manager).json() == {"items": [], "capped": False}
    assert c.patch(path, headers=manager, json=expected).status_code == 409
    assert c.get(OFFERS, headers=first).json() == {"items": [offer | {"status": "revoked", "version": 2}]}
    assert c.get(OFFERS, headers=second).json() == {"items": []}
    assert c.get("/api/v1/schedule/bookings", headers=first).json() == []
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert len([entry for entry in audit if entry["action"] == "appointment_offer_withdrawn"]) == 1

    with Session(c.app.state.engine) as db:
        issuer_id = session_user(db, c.app.state.secret, owner["Authorization"].removeprefix("Bearer "))
        assert issuer_id is not None
        assert appointment_offers.stage_appointment_reoffer(
            db, UUID(owner["X-Tenant-ID"]), issuer_id, UUID(offer["id"])) is None

    # Withdrawal releases an otherwise eligible slot; a new offer is a separate explicit action.
    day = start.date().isoformat()
    listed = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day})
    assert any(item["id"] == slot and item["available"] for item in listed.json())
    assert _issue(c, manager, slot).status_code == 201
    assert c.get(OFFERS, headers=second).json()["items"][0]["status"] == "offered"


def test_manager_withdrawal_and_customer_acceptance_have_only_one_winner(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    slot = _slot(c, owner, ids, start)
    _join(c, customer, ids, start)
    issued = _issue(c, owner, slot)
    assert issued.status_code == 201
    offer = issued.json()
    version = {"expected_version": offer["version"]}
    with ThreadPoolExecutor(max_workers=2) as executor:
        revoke = executor.submit(c.patch, f"{STAFF}/{offer['id']}/withdraw", headers=owner, json=version)
        accept = executor.submit(c.post, f"{OFFERS}/{offer['id']}/accept",
                                 headers=customer | {"Idempotency-Key": uuid4().hex}, json=version)
        withdrawn, booked = revoke.result(), accept.result()
    assert (withdrawn.status_code, booked.status_code) in [(200, 409), (409, 201)]
    assert c.get(f"{STAFF}/{offer['id']}/status", headers=owner).json() == {
        "status": "accepted" if booked.status_code == 201 else "revoked",
    }
    bookings = c.get("/api/v1/schedule/bookings", headers=customer).json()
    assert len(bookings) == int(booked.status_code == 201)


def test_cancelling_conflicting_appointment_restores_waitlist_seniority_without_stealing_hold(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    other_owner, other_ids = setup(c, timezone="UTC")
    first, second, third = (login(c) for _ in range(3))
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=11, minute=0, second=0, microsecond=0)
    alternate = c.post("/api/v1/schedule/professionals", headers=owner,
                       json={"name": "Parallel provider", "specialty": "Synthetic care"})
    assert alternate.status_code == 201, alternate.text
    original_slot = _slot(c, owner, ids, start)
    parallel_slot = _slot(c, owner, ids | {"professional_id": alternate.json()["id"]}, start)
    conflicting_slot = _slot(c, other_owner, other_ids, start)
    bookings = "/api/v1/schedule/bookings"
    booked = c.post(bookings, headers=first | {"Idempotency-Key": uuid4().hex}, json={"slot_id": conflicting_slot})
    assert booked.status_code == 201, booked.text
    existing = booked.json()
    first_entry, _, _ = [_join(c, customer, ids, start) for customer in (first, second, third)]

    issued = _issue(c, owner, original_slot)
    assert issued.status_code == 201, issued.text
    preserved = issued.json()
    assert c.get(OFFERS, headers=second).json()["items"] == [preserved]
    assert c.get(OFFERS, headers=first).json()["items"] == []
    assert c.get(WAITLIST, headers=first).json()["items"] == [first_entry]
    assert c.get(bookings, headers=first).json() == [existing]

    cancelled = c.patch(f"{bookings}/{existing['id']}", headers=first,
                        json={"action": "cancel", "expected_version": existing["version"]})
    assert cancelled.status_code == 200, cancelled.text
    assert _issue(c, owner, original_slot).json()["code"] == "SLOT_UNAVAILABLE"
    issued_next = _issue(c, owner, parallel_slot)
    assert issued_next.status_code == 201, issued_next.text
    assert c.get(OFFERS, headers=first).json()["items"] == [issued_next.json()]
    assert c.get(OFFERS, headers=second).json()["items"] == [preserved]
    assert c.get(OFFERS, headers=third).json()["items"] == []
    assert c.get(bookings, headers=second).json() == []

    for customer, offer in ((first, issued_next.json()), (second, preserved)):
        confirmed = c.post(f"{OFFERS}/{offer['id']}/accept",
                           headers=customer | {"Idempotency-Key": uuid4().hex},
                           json={"expected_version": offer["version"]})
        assert confirmed.status_code == 201, confirmed.text
        assert confirmed.json()["slot"]["id"] == offer["slot_id"]


def test_reoffer_waits_for_archived_equipment_without_staging_an_alert(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.appointment_reoffer_worker import sweep_due_reoffers
    from app.models import MobilePushAlert
    from test_mobile_push import enable, enroll

    c = schedule_client
    sends = enable(monkeypatch)
    owner, ids = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    first, second, third = (login(c) for _ in range(3))
    branch = _branch(c, owner, "Synthetic equipment clinic")
    station = _resource(c, owner, branch["id"], "Service station")
    start = datetime.now(UTC) + timedelta(days=1)
    slot = _slot(c, owner, ids | {"branch_id": branch["id"], "resource_id": station["id"]}, start)
    for actor in (first, second, third):
        enroll(c, actor)
        _join(c, actor, ids, start)
    key = {"Idempotency-Key": uuid4().hex}
    payload = {"slot_id": slot, "auto_reoffer": True}
    issued = c.post(STAFF, headers=owner | key, json=payload)
    assert issued.status_code == 201, issued.text
    prior = issued.json()
    prior_id = UUID(prior["id"])
    declined = c.patch(f"{OFFERS}/{prior_id}/decline", headers=first, json={"expected_version": 1})
    assert declined.status_code == 200, declined.text

    def staged() -> set[UUID]:
        with Session(c.app.state.engine) as db:
            return set(db.scalars(select(MobilePushAlert.source_id).join(
                AppointmentOffer, AppointmentOffer.id == MobilePushAlert.source_id,
            ).where(MobilePushAlert.kind == "waitlist", AppointmentOffer.slot_id == UUID(slot))))

    inventory = "/api/v1/resources/" + station["id"]
    archive = c.patch(inventory, headers=manager, json={"active": False, "expected_version": 1})
    assert archive.status_code == 200, archive.text
    preview = c.get(STAFF + "/preview", headers=owner, params={"slot_id": slot})
    assert preview.status_code == 200 and preview.json()["status"] == "unavailable"
    assert _issue(c, owner, slot).json()["code"] == "SLOT_UNAVAILABLE"
    replay = c.post(STAFF, headers=owner | key, json=payload)
    assert replay.status_code == 201 and replay.json() == declined.json(), replay.text

    status = f"{STAFF}/{prior_id}/status"
    cursor = UUID(int=prior_id.int - 1)
    sweep_due_reoffers(c.app.state.engine, cursor)
    assert c.get(status, headers=owner).json() == {"status": "declined", "replacement_status": None}
    assert staged() == {prior_id}
    assert c.get(OFFERS, headers=second).json()["items"] == []
    assert c.get(OFFERS, headers=third).json()["items"] == []

    reopen = c.patch(inventory, headers=manager, json={"active": True, "expected_version": archive.json()["version"]})
    assert reopen.status_code == 200, reopen.text
    sweep_due_reoffers(c.app.state.engine, cursor)
    sweep_due_reoffers(c.app.state.engine, cursor)
    replacement, = c.get(OFFERS, headers=second).json()["items"]
    assert replacement["slot_id"] == slot and replacement["status"] == "offered"
    assert staged() == {prior_id, UUID(replacement["id"])}
    assert c.get(OFFERS, headers=third).json()["items"] == []
    assert c.get("/api/v1/schedule/bookings", headers=second).json() == []
    assert sends == []  # Exercise only the private durable outbox, not delivery.
    # Revoke only this test’s synthetic enrollment so global outbox tests start empty.
    for actor in (first, second, third):
        assert c.post("/api/v1/auth/logout", headers=actor).status_code == 200


@pytest.mark.parametrize("manual_supersession", [False, True])
def test_reoffer_respects_business_local_closure_and_newer_staff_decision(
    schedule_client: TestClient, manual_supersession: bool,
) -> None:
    from datetime import time
    from zoneinfo import ZoneInfo

    from app.appointment_reoffer_worker import sweep_due_reoffers

    c = schedule_client
    local = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone="Asia/Kolkata")
    first, second, third = (login(c) for _ in range(3))
    day = datetime.now(local).date() + timedelta(days=2)
    start = datetime.combine(day, time(1, 30), local)
    assert start.astimezone(UTC).date() != day
    slot = _slot(c, owner, ids, start)
    for actor in (first, second, third):
        _join(c, actor, ids, start)

    issued = c.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": slot, "auto_reoffer": True})
    assert issued.status_code == 201, issued.text
    prior_id = UUID(issued.json()["id"])
    status_url = f"{STAFF}/{prior_id}/status"
    cursor = UUID(int=prior_id.int - 1)
    closures = "/api/v1/schedule/appointment-closures"
    assert c.put(closures, headers=owner, json={"day": day.isoformat()}).status_code == 200
    decline = c.patch(f"{OFFERS}/{prior_id}/decline", headers=first, json={"expected_version": 1})
    assert decline.status_code == 200, decline.text

    sweep_due_reoffers(c.app.state.engine, cursor)
    assert c.get(status_url, headers=owner).json() == {"status": "declined", "replacement_status": None}
    assert c.get(OFFERS, headers=second).json() == {"items": []}
    assert c.get(OFFERS, headers=third).json() == {"items": []}

    assert c.delete(f"{closures}/{day}", headers=owner).status_code == 200
    if manual_supersession:
        manual = _issue(c, owner, slot)
        assert manual.status_code == 201, manual.text
        newer = manual.json()
        declined = c.patch(f"{OFFERS}/{newer['id']}/decline", headers=second,
                           json={"expected_version": newer["version"]})
        assert declined.status_code == 200, declined.text
        # A newer staff offer took over this slot. The older automatic
        # predecessor cannot issue a third hold even when no hold remains.
    sweep_due_reoffers(c.app.state.engine, cursor)
    sweep_due_reoffers(c.app.state.engine, cursor)
    latest, = c.get(OFFERS, headers=second).json()["items"]
    assert latest["slot_id"] == slot
    if manual_supersession:
        assert latest["id"] == newer["id"] and latest["status"] == "declined"
        assert c.get(status_url, headers=owner).json() == {"status": "declined", "replacement_status": None}
    else:
        assert latest["status"] == "offered"
        assert c.get(status_url, headers=owner).json() == {
            "status": "declined", "replacement_status": "offered",
        }
    assert c.get(OFFERS, headers=third).json() == {"items": []}
    for actor in (first, second, third):
        assert c.get("/api/v1/schedule/bookings", headers=actor).json() == []


def test_leaving_waitlist_releases_offer_and_rejoining_goes_behind_existing_customer(
    schedule_client: TestClient,
) -> None:
    from app.appointment_reoffer_worker import sweep_due_reoffers

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    leaving, waiting = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    slot = _slot(c, owner, ids, start)
    original = _join(c, leaving, ids, start)
    waiting_entry = _join(c, waiting, ids, start)
    issued = c.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": slot, "auto_reoffer": True})
    assert issued.status_code == 201, issued.text
    offer = issued.json()
    assert c.get(OFFERS, headers=leaving).json() == {"items": [offer]}

    cancelled = c.patch(f"{WAITLIST}/{original['id']}/cancel", headers=leaving,
                        json={"expected_version": original["version"]})
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json() == original | {"status": "cancelled", "version": original["version"] + 1}
    revoked = offer | {"status": "revoked", "version": offer["version"] + 1}
    assert c.get(OFFERS, headers=leaving).json() == {"items": [revoked]}
    rejoined = _join(c, leaving, ids, start)
    assert rejoined["id"] != original["id"] and rejoined["status"] == "waiting"

    prior_id = UUID(offer["id"])
    sweep_due_reoffers(c.app.state.engine, UUID(int=prior_id.int - 1))
    assert c.get(f"{STAFF}/{prior_id}/status", headers=owner).json() == {"status": "revoked"}
    assert c.get(OFFERS, headers=waiting).json() == {"items": []}
    assert c.get(WAITLIST, headers=waiting).json()["items"] == [waiting_entry]
    assert c.get("/api/v1/schedule/bookings", headers=leaving).json() == []
    assert c.get("/api/v1/schedule/bookings", headers=waiting).json() == []

    # Rejoining does not revive a revoked hold or move ahead of the customer who stayed.
    issued_next = _issue(c, owner, slot)
    assert issued_next.status_code == 201, issued_next.text
    next_offer = issued_next.json()
    assert next_offer["id"] != offer["id"] and next_offer["slot_id"] == slot
    assert c.get(OFFERS, headers=waiting).json() == {"items": [next_offer]}
    assert c.get(OFFERS, headers=leaving).json() == {"items": [revoked]}
    assert c.get("/api/v1/schedule/bookings", headers=waiting).json() == []

    accepted = c.post(f"{OFFERS}/{next_offer['id']}/accept",
                      headers=waiting | {"Idempotency-Key": uuid4().hex},
                      json={"expected_version": next_offer["version"]})
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["slot"]["id"] == slot
    assert accepted.json()["status"] == "confirmed"
    assert c.get("/api/v1/schedule/bookings", headers=leaving).json() == []


@pytest.mark.parametrize("lock_crossing_us", [-1, 0, 1])
def test_reoffer_rechecks_exact_authorization_deadline_after_customer_lock(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, lock_crossing_us: int,
) -> None:
    from app.appointment_reoffer_worker import due_reoffers

    c = schedule_client
    start = datetime.now(UTC) + timedelta(days=1)
    businesses = []
    for _ in range(2):
        owner, ids = setup(c, timezone="UTC")
        first, second = login(c), login(c)
        slot = _slot(c, owner, ids, start)
        for customer in (first, second):
            _join(c, customer, ids, start)
        issued = c.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                        json={"slot_id": slot, "auto_reoffer": True})
        assert issued.status_code == 201, issued.text
        businesses.append((owner, first, second, slot, issued.json()))

    owner, first, second, slot, prior = businesses[0]
    neighbor, _, neighbor_customer, neighbor_slot, neighbor_prior = businesses[1]
    prior_id, neighbor_id = UUID(prior["id"]), UUID(neighbor_prior["id"])
    retry_window = timedelta(minutes=appointment_offers.REOFFER_RETRY_MINUTES)
    cutoff = datetime.fromisoformat(prior["expires_at"]) + retry_window
    # Keep the adjacent business eligible through the same boundary.
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(AppointmentOffer, neighbor_id)
        assert row is not None
        row.expires_at = cutoff - retry_window + timedelta(seconds=1)

    class Clock(datetime):
        stamp = cutoff - timedelta(microseconds=1)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(appointment_offers, "datetime", Clock)
    real_lock = appointment_offers.lock_offer_customer

    def lock_then_advance(db: Session, customer_id: UUID) -> None:
        real_lock(db, customer_id)
        Clock.stamp = cutoff + timedelta(microseconds=lock_crossing_us)

    with monkeypatch.context() as scoped:
        scoped.setattr(appointment_offers, "lock_offer_customer", lock_then_advance)
        with Session(c.app.state.engine) as db, db.begin():
            actor_id = session_user(db, c.app.state.secret, owner["Authorization"].removeprefix("Bearer "))
            assert actor_id is not None
            due = due_reoffers(Clock.stamp).where(AppointmentOffer.id == prior_id)
            assert db.execute(due).one()[0] == prior_id
            replacement = appointment_offers.stage_appointment_reoffer(db, UUID(owner["X-Tenant-ID"]),
                                                                        actor_id, prior_id)
    expected = lock_crossing_us < 0
    assert (replacement is not None) == expected
    with Session(c.app.state.engine) as db, db.begin():
        assert len(db.scalars(select(AppointmentOffer.id).where(AppointmentOffer.slot_id == UUID(slot))).all()) == (
            2 if expected else 1)
        if not expected:
            original = db.get(AppointmentOffer, prior_id)
            assert original is not None and original.status == "offered" and original.version == 1
            assert db.execute(due_reoffers(Clock.stamp).where(AppointmentOffer.id == prior_id)).one_or_none() is None
        neighbor_actor = session_user(db, c.app.state.secret, neighbor["Authorization"].removeprefix("Bearer "))
        assert neighbor_actor is not None
        neighbor_replacement = appointment_offers.stage_appointment_reoffer(
            db, UUID(neighbor["X-Tenant-ID"]), neighbor_actor, neighbor_id,
        )
        assert neighbor_replacement is not None

    assert [row["id"] for row in c.get(OFFERS, headers=first).json()["items"]] == [prior["id"]]
    assert [row["id"] for row in c.get(OFFERS, headers=second).json()["items"]] == (
        [str(replacement)] if expected else [])
    offered, = c.get(OFFERS, headers=neighbor_customer).json()["items"]
    assert offered["id"] == str(neighbor_replacement) and offered["slot_id"] == neighbor_slot
    bookings = "/api/v1/schedule/bookings"
    assert c.get(bookings, headers=second).json() == []
    assert c.get(bookings, headers=neighbor_customer).json() == []
    confirmed = c.post(f"{OFFERS}/{neighbor_replacement}/accept",
                       headers=neighbor_customer | {"Idempotency-Key": uuid4().hex},
                       json={"expected_version": offered["version"]})
    assert confirmed.status_code == 201, confirmed.text
    assert confirmed.json()["slot"]["id"] == neighbor_slot
    assert [row["id"] for row in c.get(bookings, headers=neighbor_customer).json()] == [confirmed.json()["id"]]
    assert c.get(bookings, headers=second).json() == []


def test_opted_in_reoffer_waits_for_exact_slot_to_be_released_by_customer_move(
    schedule_client: TestClient,
) -> None:
    from app.appointment_reoffer_worker import sweep_due_reoffers

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    first, next_customer, later, booked = (login(c) for _ in range(4))
    start = datetime.now(UTC) + timedelta(days=2)
    original_slot = _slot(c, owner, ids, start)
    alternate_slot = _slot(c, owner, ids, start + timedelta(hours=3))
    for actor in (first, next_customer, later):
        _join(c, actor, ids, start)

    issued = c.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": original_slot, "auto_reoffer": True})
    assert issued.status_code == 201, issued.text
    prior = issued.json()
    declined = c.patch(f"{OFFERS}/{prior['id']}/decline", headers=first,
                       json={"expected_version": prior["version"]})
    assert declined.status_code == 200, declined.text
    cursor = UUID(int=UUID(prior["id"]).int - 1)
    bookings = "/api/v1/schedule/bookings"
    taken = c.post(bookings, headers=booked | {"Idempotency-Key": uuid4().hex},
                   json={"slot_id": original_slot})
    assert taken.status_code == 201, taken.text
    original = taken.json()

    sweep_due_reoffers(c.app.state.engine, cursor)
    assert c.get(f"{STAFF}/{prior['id']}/status", headers=owner).json() == {
        "status": "declined", "replacement_status": None,
    }
    assert c.get(OFFERS, headers=next_customer).json()["items"] == []
    assert c.get(bookings, headers=booked).json() == [original]
    assert c.get(WAITLIST, headers=next_customer).json()["items"][0]["status"] == "waiting"

    moved = c.post(f"{bookings}/{original['id']}/reschedule",
                   headers=booked | {"Idempotency-Key": uuid4().hex},
                   json={"slot_id": alternate_slot, "expected_version": original["version"]})
    assert moved.status_code == 201, moved.text
    moved_history = c.get(bookings, headers=booked).json()
    moved_by_id = {item["id"]: item for item in moved_history}
    assert moved_by_id[original["id"]]["status"] == "cancelled"
    assert moved_by_id[moved.json()["id"]]["status"] == "confirmed"
    assert moved_by_id[moved.json()["id"]]["slot"]["id"] == alternate_slot

    sweep_due_reoffers(c.app.state.engine, cursor)
    replacement, = c.get(OFFERS, headers=next_customer).json()["items"]
    assert replacement["slot_id"] == original_slot and replacement["status"] == "offered"
    assert c.get(OFFERS, headers=later).json()["items"] == []
    assert c.get(bookings, headers=next_customer).json() == []
    with Session(c.app.state.engine) as db:
        rows = db.scalars(select(AppointmentOffer).where(
            AppointmentOffer.slot_id == UUID(original_slot),
        )).all()
        assert {str(row.id): row.status for row in rows} == {
            prior["id"]: "declined", replacement["id"]: "offered",
        }

    accepted = c.post(f"{OFFERS}/{replacement['id']}/accept",
                      headers=next_customer | {"Idempotency-Key": uuid4().hex},
                      json={"expected_version": replacement["version"]})
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["slot"]["id"] == original_slot
    final_by_id = {item["id"]: item for item in c.get(bookings, headers=booked).json()}
    assert set(final_by_id) == set(moved_by_id)
    assert final_by_id[moved.json()["id"]] == moved_by_id[moved.json()["id"]]
    # The old slot projection can change as someone else books it; the
    # cancelled record and its original scheduled interval must not.
    old_before, old_after = moved_by_id[original["id"]], final_by_id[original["id"]]
    assert old_before["slot"]["available"] is True
    assert old_after["slot"]["available"] is False
    for key in ("id", "token_number", "status", "version", "source", "deadline", "actual_start", "actual_finish"):
        assert old_after[key] == old_before[key]
    for key in ("id", "starts_at", "ends_at", "tenant_id", "professional_id", "service_id"):
        assert old_after["slot"][key] == old_before["slot"][key]


def test_reopening_appointment_day_does_not_renew_waitlist_hold_that_expired(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import schedule_api
    from test_customer_reschedule import book, key

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    first, next_customer, existing = [login(c) for _ in range(3)]
    now = datetime.now(UTC)
    start = (now + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    target = _slot(c, owner, ids, start)
    kept = book(c, existing, _slot(c, owner, ids, start + timedelta(hours=1)))
    for customer in (first, next_customer):
        _join(c, customer, ids, start)

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = now
    monkeypatch.setattr(appointment_offers, "datetime", Clock)
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    offered = _issue(c, manager, target)
    assert offered.status_code == 201, offered.text
    hold = offered.json()
    closures = "/api/v1/schedule/appointment-closures"
    closed = c.put(closures, headers=manager, json={"day": start.date().isoformat()})
    assert closed.status_code == 200, closed.text
    path = f"{OFFERS}/{hold['id']}/accept"
    headers = key(first)
    plan = {"expected_version": hold["version"]}
    blocked = c.post(path, headers=headers, json=plan)
    assert blocked.status_code == 409 and blocked.json()["code"] == "SLOT_UNAVAILABLE", blocked.text

    Clock.stamp = datetime.fromisoformat(hold["expires_at"])
    expired = hold | {"status": "expired"}
    assert c.get(OFFERS, headers=first).json() == {"items": [expired]}
    new_while_closed = _issue(c, manager, target)
    assert new_while_closed.status_code == 409 and new_while_closed.json()["code"] == "SLOT_UNAVAILABLE"
    assert c.delete(f"{closures}/{start.date()}", headers=manager).status_code == 200
    stale = c.post(path, headers=headers, json=plan)
    assert stale.status_code == 409 and stale.json()["code"] == "OFFER_EXPIRED", stale.text
    bookings = "/api/v1/schedule/bookings"
    for customer in (first, next_customer):
        assert c.get(bookings, headers=customer).json() == []

    reissued = _issue(c, manager, target)
    assert reissued.status_code == 201 and reissued.json()["id"] != hold["id"], reissued.text
    new = reissued.json()
    assert c.get(OFFERS, headers=first).json() == {"items": [expired | {"version": hold["version"] + 1}]}
    assert c.get(OFFERS, headers=next_customer).json() == {"items": [new]}
    accepted = c.post(f"{OFFERS}/{new['id']}/accept", headers=key(next_customer),
                      json={"expected_version": new["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == target, accepted.text
    assert accepted.json()["token_number"] == kept["token_number"] + 1
    assert c.get(bookings, headers=first).json() == []
    assert c.get(bookings, headers=existing).json() == [kept]


def test_closed_day_decline_reoffers_to_next_available_customer_after_reopening(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    neighbor, neighbor_fields = setup(c, timezone="UTC")
    first, conflicting, available = (login(c) for _ in range(3))
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    target = _slot(c, owner, fields, start)
    neighboring_slot = _slot(c, neighbor, neighbor_fields, start + timedelta(minutes=20))
    bookings = "/api/v1/schedule/bookings"
    closures = "/api/v1/schedule/appointment-closures"
    day = start.date().isoformat()

    for actor in (first, conflicting, available):
        _join(c, actor, fields, start)
    issued = _issue(c, owner, target)
    assert issued.status_code == 201, issued.text
    original = issued.json()
    assert c.get(OFFERS, headers=first).json() == {"items": [original]}

    assert c.put(closures, headers=owner, json={"day": day}).status_code == 200
    neighboring_visit = c.post(bookings, headers=conflicting | {"Idempotency-Key": uuid4().hex},
                               json={"slot_id": neighboring_slot})
    assert neighboring_visit.status_code == 201, neighboring_visit.text

    declined = c.patch(f"{OFFERS}/{original['id']}/decline", headers=first, json={
        "expected_version": original["version"],
    })
    assert declined.status_code == 200 and declined.json()["status"] == "declined", declined.text
    unavailable = _issue(c, owner, target)
    assert (unavailable.status_code, unavailable.json()["code"]) == (409, "SLOT_UNAVAILABLE"), unavailable.text
    for actor in (conflicting, available):
        assert c.get(OFFERS, headers=actor).json() == {"items": []}

    assert c.delete(f"{closures}/{day}", headers=owner).status_code == 200
    new_key = uuid4().hex
    replacement = _issue(c, owner, target, new_key)
    assert replacement.status_code == 201, replacement.text
    hold = replacement.json()
    assert hold["id"] != original["id"] and hold["slot_id"] == target
    assert _issue(c, owner, target, new_key).json() == hold
    assert c.get(OFFERS, headers=conflicting).json() == {"items": []}
    assert c.get(OFFERS, headers=available).json() == {"items": [hold]}
    assert c.get(bookings, headers=available).json() == []

    accepted = c.post(f"{OFFERS}/{hold['id']}/accept", headers=available | {"Idempotency-Key": uuid4().hex},
                      json={"expected_version": hold["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == target, accepted.text
    assert c.get(bookings, headers=available).json() == [accepted.json()]
    assert c.get(bookings, headers=conflicting).json() == [neighboring_visit.json()]
    assert c.get(bookings, headers=first).json() == []


def test_declining_one_service_offer_preserves_customer_hold_for_another_service(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, primary = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    first, next_primary, next_secondary = (login(c) for _ in range(3))
    service = c.post("/api/v1/services", headers=owner, json={
        "name": "Independent follow-up service", "duration_min": 30, "capacity": 1,
    })
    assert service.status_code == 201, service.text
    secondary = primary | {"service_id": service.json()["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    later = start + timedelta(hours=1)
    primary_slot = _slot(c, owner, primary, start)
    secondary_slot = _slot(c, owner, secondary, later)
    for actor, scope, at in ((first, primary, start), (first, secondary, later),
                             (next_primary, primary, start), (next_secondary, secondary, later)):
        _join(c, actor, scope, at)

    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(_issue, c, manager, target) for target in (primary_slot, secondary_slot)]
        main, other = [request.result(timeout=15) for request in requests]
    assert main.status_code == other.status_code == 201, (main.text, other.text)
    main_hold, other_hold = main.json(), other.json()
    assert {row["id"]: row for row in c.get(OFFERS, headers=first).json()["items"]} == {
        main_hold["id"]: main_hold, other_hold["id"]: other_hold,
    }
    bookings = "/api/v1/schedule/bookings"
    for actor in (first, next_primary, next_secondary):
        assert c.get(bookings, headers=actor).json() == []

    declined = c.patch(f"{OFFERS}/{main_hold['id']}/decline", headers=first,
                       json={"expected_version": main_hold["version"]})
    assert declined.status_code == 200 and declined.json()["status"] == "declined", declined.text
    reissued = _issue(c, manager, primary_slot)
    assert reissued.status_code == 201, reissued.text
    assert c.get(OFFERS, headers=next_primary).json() == {"items": [reissued.json()]}
    assert c.get(OFFERS, headers=next_secondary).json() == {"items": []}
    assert {row["id"]: row for row in c.get(OFFERS, headers=first).json()["items"]}[other_hold["id"]] == other_hold
    busy = _issue(c, manager, secondary_slot)
    assert (busy.status_code, busy.json()["code"]) == (409, "SLOT_UNAVAILABLE"), busy.text

    for token, actor, hold in ((1, next_primary, reissued.json()), (2, first, other_hold)):
        payload = {"expected_version": hold["version"]}
        url = f"{OFFERS}/{hold['id']}/accept"
        key = actor | {"Idempotency-Key": uuid4().hex}
        booking = c.post(url, headers=key, json=payload)
        assert booking.status_code == 201, booking.text
        assert (booking.json()["token_number"], booking.json()["slot"]["id"]) == (token, hold["slot_id"])
        assert c.post(url, headers=key, json=payload).json() == booking.json()
        assert c.get(bookings, headers=actor).json() == [booking.json()]
    assert c.get(OFFERS, headers=next_secondary).json() == {"items": []}
    assert c.get(bookings, headers=next_secondary).json() == []


def test_reoffer_sweep_reissues_expired_hold_but_keeps_near_expiry_accepted_booking(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import appointment_reoffer_worker, schedule_api
    from test_customer_reschedule import key

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    first, second, third = (login(c) for _ in range(3))
    now = datetime.now(UTC)
    tomorrow = now + timedelta(days=2)
    targets = [_slot(c, owner, fields, tomorrow + timedelta(hours=i)) for i in range(2)]
    for actor in (first, second, third):
        _join(c, actor, fields, tomorrow)

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = now
    for module in (appointment_offers, appointment_reoffer_worker, schedule_api):
        monkeypatch.setattr(module, "datetime", Clock)
    holds = []
    for target in targets:
        made = c.post(STAFF, headers=key(owner), json={"slot_id": target, "auto_reoffer": True})
        assert made.status_code == 201, made.text
        holds.append(made.json())
    assert c.get(OFFERS, headers=first).json() == {"items": [holds[0]]}
    assert c.get(OFFERS, headers=second).json() == {"items": [holds[1]]}
    assert holds[0]["expires_at"] == holds[1]["expires_at"]
    cutoff = datetime.fromisoformat(holds[0]["expires_at"])
    Clock.stamp = cutoff - timedelta(microseconds=1)
    acceptance = f"{OFFERS}/{holds[0]['id']}/accept"
    headers = key(first)
    body = {"expected_version": holds[0]["version"]}
    accepted = c.post(acceptance, headers=headers, json=body)
    assert accepted.status_code == 201, accepted.text

    Clock.stamp = cutoff
    cursor = UUID(int=min(UUID(hold["id"]).int for hold in holds) - 1)
    for _ in range(2):
        appointment_reoffer_worker.sweep_due_reoffers(c.app.state.engine, cursor)
    assert c.get(f"{STAFF}/{holds[0]['id']}/status", headers=owner).json() == {"status": "accepted"}
    assert c.get(f"{STAFF}/{holds[1]['id']}/status", headers=owner).json() == {
        "status": "expired", "replacement_status": "offered",
    }
    [replacement] = c.get(OFFERS, headers=third).json()["items"]
    assert replacement["slot_id"] == targets[1]
    assert replacement["id"] not in {hold["id"] for hold in holds}
    repeated = c.post(acceptance, headers=headers, json=body)
    assert repeated.status_code == 201 and repeated.json() == accepted.json(), repeated.text
    bookings = "/api/v1/schedule/bookings"
    assert c.get(bookings, headers=first).json() == [accepted.json()]
    assert c.get(bookings, headers=second).json() == []
    assert c.get(bookings, headers=third).json() == []
    next_booking = c.post(f"{OFFERS}/{replacement['id']}/accept", headers=key(third),
                          json={"expected_version": replacement["version"]})
    assert next_booking.status_code == 201, next_booking.text
    assert (next_booking.json()["slot"]["id"], next_booking.json()["token_number"]) == (targets[1], 2)


def test_provider_absence_keeps_hold_and_allows_offer_at_exact_return_boundary(schedule_client: TestClient) -> None:
    from test_customer_reschedule import key
    from test_service_modes import _member

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    first, second = login(c), login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    return_at = start + timedelta(minutes=30)
    affected = _slot(c, owner, fields, start)
    boundary = _slot(c, owner, fields, return_at)
    tomorrow = _slot(c, owner, fields, start + timedelta(days=1))
    reception = "/api/v1/schedule/reception-bookings"
    already_confirmed = c.post(reception, headers=key(desk), json={"slot_id": tomorrow})
    assert already_confirmed.status_code == 201, already_confirmed.text
    before = already_confirmed.json()
    for actor in (first, second):
        _join(c, actor, fields, start)
    issued = _issue(c, desk, affected)
    assert issued.status_code == 201, issued.text
    hold = issued.json()

    incident = f"/api/v1/schedule/disruptions/{uuid4()}"
    reported = c.put(incident, headers=owner, json={
        "cause": "staff_absence", "professional_id": fields["professional_id"], "blocks_appointments": True,
        "start_at": start.isoformat(), "end_at": return_at.isoformat(),
    })
    assert reported.status_code == 200, reported.text
    old_path = f"{OFFERS}/{hold['id']}/accept"
    headers = key(first)
    body = {"expected_version": hold["version"]}
    blocked = c.post(old_path, headers=headers, json=body)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "SLOT_UNAVAILABLE"), blocked.text
    assert c.get(OFFERS, headers=first).json() == {"items": [hold]}

    elsewhere = _issue(c, desk, boundary)
    assert elsewhere.status_code == 201, elsewhere.text
    assert c.get(OFFERS, headers=second).json() == {"items": [elsewhere.json()]}
    later = c.post(f"{OFFERS}/{elsewhere.json()['id']}/accept", headers=key(second),
                   json={"expected_version": elsewhere.json()["version"]})
    assert later.status_code == 201 and later.json()["slot"]["id"] == boundary, later.text
    assert datetime.fromisoformat(later.json()["slot"]["starts_at"]) == return_at
    assert later.json()["token_number"] == before["token_number"] + 1
    assert next(row for row in c.get(reception, headers=desk).json() if row["id"] == before["id"]) == before

    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    bookings = "/api/v1/schedule/bookings"
    assert c.get(bookings, headers=first).json() == []
    accepted = c.post(old_path, headers=headers, json=body)
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == affected, accepted.text
    assert accepted.json()["token_number"] == later.json()["token_number"] + 1
    assert c.post(old_path, headers=headers, json=body).json() == accepted.json()
    assert c.get(bookings, headers=second).json() == [later.json()]
    assert next(row for row in c.get(reception, headers=desk).json() if row["id"] == before["id"]) == before


def test_manager_withdrawal_releases_one_equipped_slot_without_stealing_adjacent_hold(schedule_client: TestClient) -> None:
    from test_customer_reschedule import book, key

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    first, second, third, neighbor = (login(c) for _ in range(4))
    branch = _branch(c, owner, "Equipped offer practice")
    machine = _resource(c, owner, branch["id"], "Shared treatment machine")
    assignment = fields | {"branch_id": branch["id"], "resource_id": machine["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    first_slot, second_slot, reserved = [_slot(c, owner, assignment, start + timedelta(minutes=i * 30)) for i in range(3)]
    kept = book(c, neighbor, reserved)
    for actor in (first, second, third):
        _join(c, actor, fields, start)
    offers = [_issue(c, manager, target) for target in (first_slot, second_slot)]
    assert [response.status_code for response in offers] == [201, 201], [response.text for response in offers]
    first_hold, retained_hold = [response.json() for response in offers]
    assert c.get(OFFERS, headers=first).json() == {"items": [first_hold]}
    assert c.get(OFFERS, headers=second).json() == {"items": [retained_hold]}

    withdrawn = c.patch(f"{STAFF}/{first_hold['id']}/withdraw", headers=manager,
                        json={"expected_version": first_hold["version"]})
    assert withdrawn.status_code == 200 and withdrawn.json() == {"status": "revoked"}, withdrawn.text
    assert c.get(OFFERS, headers=second).json() == {"items": [retained_hold]}
    assert c.get(OFFERS, headers=third).json() == {"items": []}
    catalog = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
    assert catalog.status_code == 200, catalog.text
    assert [row["id"] for row in catalog.json()] == [first_slot]

    replacement = _issue(c, manager, first_slot)
    assert replacement.status_code == 201, replacement.text
    assert c.get(OFFERS, headers=third).json() == {"items": [replacement.json()]}
    bookings = "/api/v1/schedule/bookings"
    for token, actor, offer in ((2, second, retained_hold), (3, third, replacement.json())):
        assert c.get(bookings, headers=actor).json() == []
        path = f"{OFFERS}/{offer['id']}/accept"
        headers = key(actor)
        payload = {"expected_version": offer["version"]}
        booked = c.post(path, headers=headers, json=payload)
        assert booked.status_code == 201, booked.text
        assert (booked.json()["slot"]["id"], booked.json()["token_number"]) == (offer["slot_id"], token)
        assert c.post(path, headers=headers, json=payload).json() == booked.json()
    assert c.get(bookings, headers=first).json() == []
    assert c.get(bookings, headers=neighbor).json() == [kept]


def test_offer_expiring_at_slot_start_keeps_later_hold_and_allows_fresh_later_choice(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import schedule_api
    from test_customer_reschedule import key

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    first, second = login(c), login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    early, held, free = [_slot(c, owner, fields, start + timedelta(hours=i)) for i in range(3)]
    for actor in (first, second):
        _join(c, actor, fields, start)

    class Clock(datetime):
        stamp = start - timedelta(minutes=5)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    for module in (appointment_offers, schedule_api):
        monkeypatch.setattr(module, "datetime", Clock)
    first_offer, second_offer = [_issue(c, owner, target) for target in (early, held)]
    assert first_offer.status_code == second_offer.status_code == 201
    expires, retained = first_offer.json(), second_offer.json()
    assert datetime.fromisoformat(expires["expires_at"]) == start
    Clock.stamp = start
    failed = c.post(f"{OFFERS}/{expires['id']}/accept", headers=key(first),
                    json={"expected_version": expires["version"]})
    assert (failed.status_code, failed.json()["code"]) == (409, "OFFER_EXPIRED"), failed.text
    assert c.get(OFFERS, headers=second).json() == {"items": [retained]}
    unavailable = _issue(c, owner, early)
    assert (unavailable.status_code, unavailable.json()["code"]) == (409, "SLOT_UNAVAILABLE"), unavailable.text
    offered_later = _issue(c, owner, free)
    assert offered_later.status_code == 201, offered_later.text
    assert {row["id"]: row["status"] for row in c.get(OFFERS, headers=first).json()["items"]} == {
        expires["id"]: "expired", offered_later.json()["id"]: "offered",
    }
    bookings = "/api/v1/schedule/bookings"
    for actor, offer in ((first, offered_later.json()), (second, retained)):
        assert c.get(bookings, headers=actor).json() == []
        accepted = c.post(f"{OFFERS}/{offer['id']}/accept", headers=key(actor),
                          json={"expected_version": offer["version"]})
        assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == offer["slot_id"], accepted.text
        assert c.get(bookings, headers=actor).json() == [accepted.json()]
