"""Staff-proposed appointment changes through the real PostgreSQL API."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import WorkspaceAudit

from test_customer_reschedule import book, key, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
SCHEDULE = "/api/v1/schedule"
PROPOSALS = f"{SCHEDULE}/reschedule-proposals"


def offer(c: TestClient, owner: dict[str, str], original: dict, target: str):
    return c.post(f"{SCHEDULE}/reception-bookings/{original['id']}/proposals", headers=owner,
                  json={"expected_version": original["version"], "slot_id": target})


def test_staff_proposal_needs_customer_consent_and_is_replay_safe(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other_owner, other_ids = setup(c)
    customer, outsider = login(c), login(c)
    now = datetime.now(UTC)
    start = now + timedelta(days=2)
    old, first, second = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3))
    foreign = slot(c, other_owner, other_ids, start)
    original = book(c, customer, old)
    assert offer(c, other_owner, original, second).status_code == 404
    assert offer(c, owner, original, foreign).status_code == 404
    proposed = offer(c, owner, original, first)
    assert proposed.status_code == 201, proposed.text
    proposal = proposed.json()
    assert proposal["status"] == "pending"
    assert proposal["booking_id"] == original["id"]
    assert proposal["current"]["id"] == old
    assert proposal["replacement"]["id"] == first
    assert now < datetime.fromisoformat(proposal["expires_at"]) <= now + timedelta(hours=24, minutes=1)
    assert offer(c, owner, original, first).json()["id"] == proposal["id"]
    assert offer(c, owner, original, second).json()["code"] == "PROPOSAL_ALREADY_PENDING"
    assert c.get(PROPOSALS, headers=outsider).json() == []
    assert c.get(PROPOSALS, headers=customer).json()[0]["id"] == proposal["id"]
    path = f"{PROPOSALS}/{proposal['id']}"
    assert c.post(f"{path}/accept", headers=key(outsider), json={}).status_code == 404
    assert c.post(f"{path}/decline", headers=outsider, json={}).status_code == 404
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"
    # A proposal is not a hold: another customer may still reserve the target.
    asserts_public = c.get(f"{SCHEDULE}/catalog", params={"tenant_id": owner["X-Tenant-ID"]})
    assert first in [row["id"] for row in asserts_public.json()]
    book(c, outsider, first)
    blocked = c.post(f"{path}/accept", headers=key(customer), json={})
    assert blocked.status_code == 409 and blocked.json()["code"] == "SLOT_UNAVAILABLE"
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"
    assert c.post(f"{path}/decline", headers=customer, json={}).json()["status"] == "declined"
    assert c.post(f"{path}/decline", headers=customer, json={}).json()["status"] == "declined"
    assert c.post(f"{path}/accept", headers=key(customer), json={}).json()["code"] == "PROPOSAL_NOT_ACTIVE"

    issued = offer(c, owner, original, second)
    assert issued.status_code == 201, issued.text
    path = f"{PROPOSALS}/{issued.json()['id']}/accept"
    replay = key(customer)
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(lambda _: c.post(path, headers=replay, json={}), range(2)))
    assert [r.status_code for r in replies] == [201, 201]
    assert replies[0].json()["id"] == replies[1].json()["id"]
    assert replies[0].json()["slot"]["id"] == second
    assert c.post(path, headers=key(customer), json={}).json()["code"] == "PROPOSAL_NOT_ACTIVE"
    rows = {row["id"]: row for row in c.get(f"{SCHEDULE}/bookings", headers=customer).json()}
    assert len(rows) == 2
    assert rows[original["id"]]["status"] == "cancelled"
    assert rows[replies[0].json()["id"]]["status"] == "confirmed"
    proposals = {row["id"]: row for row in c.get(PROPOSALS, headers=customer).json()}
    assert proposals[issued.json()["id"]]["status"] == "accepted"


def test_proposal_cannot_override_deadline_or_moved_original(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    old, risky, alternative = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3))
    booked = c.post(f"{SCHEDULE}/bookings", headers=key(customer), json={
        "slot_id": old, "deadline": (start + timedelta(minutes=65)).isoformat(),
    })
    assert booked.status_code == 201, booked.text
    original = booked.json()
    assert offer(c, owner, original, alternative).json()["code"] == "INVALID_DEADLINE"
    issued = offer(c, owner, original, risky)
    assert issued.status_code == 201, issued.text
    proposal = issued.json()
    assert proposal["deadline"] == original["deadline"]
    path = f"{PROPOSALS}/{proposal['id']}/accept"
    response = c.post(path, headers=key(customer), json={"accept_risk": False})
    assert response.status_code == 409 and response.json()["code"] == "DEADLINE_RISK"
    response = c.post(f"{SCHEDULE}/bookings/{original['id']}/reschedule", headers=key(customer), json={
        "slot_id": alternative, "expected_version": original["version"], "deadline": None,
    })
    assert response.status_code == 201, response.text
    assert c.get(PROPOSALS, headers=customer).json()[0]["status"] == "superseded"
    assert c.post(path, headers=key(customer), json={"accept_risk": True}).json()["code"] == "STALE_VERSION"



def test_closure_after_proposal_preserves_booking_and_requires_fresh_acceptance(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    replacement_start = start + timedelta(days=1)
    old = slot(c, owner, ids, start)
    target = slot(c, owner, ids, replacement_start)
    original = book(c, customer, old)
    pending = offer(c, owner, original, target)
    assert pending.status_code == 201, pending.text
    proposal = pending.json()
    day = replacement_start.date().isoformat()
    closed = c.put(f"{SCHEDULE}/appointment-closures", headers=owner, json={"day": day})
    assert closed.status_code == 200, closed.text
    path = f"{PROPOSALS}/{proposal['id']}/accept"
    request = key(customer)
    denied = c.post(path, headers=request, json={})
    assert denied.status_code == 409 and denied.json()["code"] == "SLOT_UNAVAILABLE"
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"
    waiting = c.get(PROPOSALS, headers=customer).json()[0]
    assert waiting["status"] == "pending" and waiting["replacement"]["available"] is False
    assert c.delete(f"{SCHEDULE}/appointment-closures/{day}", headers=owner).status_code == 200
    accepted = c.post(path, headers=request, json={})
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["slot"]["id"] == target

def test_simultaneous_customer_decisions_have_one_booking_outcome(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    old, target, adjacent = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3))
    original = book(c, customer, old)
    neighbor = login(c)
    existing_neighbor = book(c, neighbor, adjacent)
    issued = offer(c, owner, original, target)
    assert issued.status_code == 201, issued.text
    proposal_id = issued.json()["id"]
    path = f"{PROPOSALS}/{proposal_id}"
    request = key(customer)
    ready = Barrier(2)

    def decide(action: str):
        ready.wait(timeout=5)
        return c.post(f"{path}/{action}", headers=request if action == "accept" else customer, json={})

    with ThreadPoolExecutor(max_workers=2) as pool:
        accepted, declined = list(pool.map(decide, ("accept", "decline")))

    assert (accepted.status_code, declined.status_code) in {(201, 409), (409, 200)}
    rows = {row["id"]: row for row in c.get(f"{SCHEDULE}/bookings", headers=customer).json()}
    decision = c.get(PROPOSALS, headers=customer).json()[0]
    if accepted.status_code == 201:
        replacement = accepted.json()
        assert declined.json()["code"] == "PROPOSAL_NOT_ACTIVE"
        assert decision["status"] == "accepted"
        assert rows[original["id"]]["status"] == "cancelled"
        assert set(rows) == {original["id"], replacement["id"]}
        assert rows[replacement["id"]]["status"] == "confirmed"
        assert rows[replacement["id"]]["slot"]["id"] == target
        assert c.post(f"{path}/accept", headers=request, json={}).json()["id"] == replacement["id"]
    else:
        assert accepted.json()["code"] == "PROPOSAL_NOT_ACTIVE"
        assert declined.json()["status"] == decision["status"] == "declined"
        assert set(rows) == {original["id"]}
        assert rows[original["id"]]["status"] == "confirmed"
        assert rows[original["id"]]["version"] == original["version"]
        assert rows[original["id"]]["slot"]["id"] == old
        assert c.post(f"{path}/decline", headers=customer, json={}).json()["status"] == "declined"

    assert decision["id"] == proposal_id
    assert c.get(f"{SCHEDULE}/bookings", headers=neighbor).json()[0]["id"] == existing_neighbor["id"]
    with Session(c.app.state.engine) as db:
        actions = list(db.scalars(select(WorkspaceAudit.action).where(
            WorkspaceAudit.subject_id == UUID(proposal_id),
            WorkspaceAudit.action.in_(("reschedule_proposal_accepted", "reschedule_proposal_declined")),
        )))
    assert actions == [f"reschedule_proposal_{decision['status']}"]


def test_staff_proposal_waits_for_willing_release_of_a_waitlist_hold(
    schedule_client: TestClient,
) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_service_modes import _member

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    customer, waitlisted = login(c), login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    old, target = [slot(c, owner, ids, start + timedelta(hours=i)) for i in range(2)]
    original = book(c, customer, old)
    proposed = offer(c, desk, original, target)
    assert proposed.status_code == 201, proposed.text
    proposal = proposed.json()
    assert proposal["status"] == "pending" and proposal["replacement"]["available"] is True

    _join(c, waitlisted, ids, start + timedelta(hours=1))
    issued = _issue(c, desk, target)
    assert issued.status_code == 201, issued.text
    hold = issued.json()
    booking_path = f"{SCHEDULE}/bookings"
    accept = f"{PROPOSALS}/{proposal['id']}/accept"
    accept_headers = key(customer)
    blocked = c.post(accept, headers=accept_headers, json={})
    assert blocked.status_code == 409 and blocked.json()["code"] == "SLOT_UNAVAILABLE", blocked.text
    [waiting_proposal] = c.get(PROPOSALS, headers=customer).json()
    assert waiting_proposal["id"] == proposal["id"] and waiting_proposal["status"] == "pending"
    assert waiting_proposal["replacement"]["available"] is False
    assert c.get(booking_path, headers=customer).json() == [original]
    assert c.get(booking_path, headers=waitlisted).json() == []
    assert c.get(OFFERS, headers=waitlisted).json() == {"items": [hold]}

    relinquished = c.patch(f"{OFFERS}/{hold['id']}/decline", headers=waitlisted,
                           json={"expected_version": hold["version"]})
    assert relinquished.status_code == 200 and relinquished.json()["status"] == "declined", relinquished.text
    assert c.get(PROPOSALS, headers=customer).json() == [proposal]
    assert c.get(booking_path, headers=customer).json() == [original]

    retry = c.post(accept, headers=accept_headers, json={})
    assert retry.status_code == 201, retry.text
    replacement = retry.json()
    assert replacement["slot"]["id"] == target and replacement["token_number"] == original["token_number"] + 1
    replay = c.post(accept, headers=accept_headers, json={})
    assert replay.status_code == 201 and replay.json() == replacement
    [recorded] = c.get(PROPOSALS, headers=customer).json()
    assert recorded["status"] == "accepted" and recorded["id"] == proposal["id"]
    assert c.get(booking_path, headers=waitlisted).json() == []
    assert c.get(OFFERS, headers=waitlisted).json() == {"items": [relinquished.json()]}
    assert {row["id"]: row["status"] for row in c.get(booking_path, headers=customer).json()} == {
        original["id"]: "cancelled", replacement["id"]: "confirmed",
    }


def test_confirming_proposal_rechecks_deadline_after_alternate_staff_overrun(
    schedule_client: TestClient, monkeypatch,
) -> None:
    from app import schedule_api
    from test_service_modes import _member
    from test_slot_assignments import professional

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    customer, earlier_customer = login(c), login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    alternate = ids | professional(c, owner, "Alternate synthetic staff")
    earlier = book(c, earlier_customer, slot(c, owner, alternate, start))
    old_slot = slot(c, owner, ids, start + timedelta(minutes=55))
    target = slot(c, owner, alternate, start + timedelta(minutes=60))
    deadline = start + timedelta(minutes=90)
    bookings = f"{SCHEDULE}/bookings"
    initial = c.post(bookings, headers=key(customer), json={"slot_id": old_slot, "deadline": deadline.isoformat()})
    assert initial.status_code == 201, initial.text
    original = initial.json()

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = start
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    proposed = offer(c, desk, original, target)
    assert proposed.status_code == 201, proposed.text
    proposal = proposed.json()
    assert datetime.fromisoformat(proposal["replacement"]["upper_finish"]) == deadline
    assert datetime.fromisoformat(proposal["deadline"]) == deadline
    action = f"{SCHEDULE}/reception-bookings/{earlier['id']}"
    checked = c.patch(action, headers=desk, json={"action": "check_in", "expected_version": earlier["version"]})
    assert checked.status_code == 200, checked.text

    active = c.patch(action, headers=desk, json={"action": "start", "expected_version": checked.json()["version"]})
    assert active.status_code == 200, active.text
    Clock.stamp = start + timedelta(minutes=20)
    extending = c.patch(action, headers=desk, json={
        "action": "extend", "expected_version": active.json()["version"], "remaining_min": 50,
    })
    assert extending.status_code == 200, extending.text
    [fresh] = c.get(PROPOSALS, headers=customer).json()
    assert fresh["id"] == proposal["id"] and fresh["status"] == "pending" and fresh["replacement"]["available"]
    assert datetime.fromisoformat(fresh["replacement"]["upper_finish"]) == deadline + timedelta(minutes=10)
    accept = f"{PROPOSALS}/{proposal['id']}/accept"
    consent = key(customer)
    stopped = c.post(accept, headers=consent, json={})
    assert stopped.status_code == 409 and stopped.json()["code"] == "DEADLINE_RISK", stopped.text
    assert c.get(bookings, headers=customer).json() == [original]

    Clock.stamp = start + timedelta(minutes=45)
    done = c.patch(action, headers=desk, json={"action": "complete", "expected_version": extending.json()["version"]})
    assert done.status_code == 200 and done.json()["status"] == "completed", done.text
    [recovered] = c.get(PROPOSALS, headers=customer).json()
    assert recovered["status"] == "pending"
    assert datetime.fromisoformat(recovered["replacement"]["upper_finish"]) == deadline
    assert c.get(bookings, headers=customer).json() == [original]

    moved = c.post(accept, headers=consent, json={})
    assert moved.status_code == 201, moved.text
    receipt = moved.json()
    assert receipt["slot"]["id"] == target and datetime.fromisoformat(receipt["deadline"]) == deadline
    assert receipt["token_number"] == original["token_number"] + 1
    replay = c.post(accept, headers=consent, json={})
    assert replay.status_code == 201 and replay.json() == receipt
    assert c.get(bookings, headers=earlier_customer).json()[0]["id"] == earlier["id"]
