"""Exercise real desk workflow and read-only ticket privacy on PostgreSQL."""
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schedule_api, ticket_reference_api
from app.models import LiveQueueToken

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture
PUBLIC = "/api/v1/ticket-status"


@pytest.mark.parametrize("transfer", [False, True], ids=["single-counter", "held-counter-transfer"])
def test_ticket_reference_follows_counter_and_stays_private(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, transfer: bool,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    other, _ = setup(c)
    customer = login(c)
    queue = "/api/v1/queue"

    def created(path: str, payload: dict):
        result = c.post(path, headers=owner | {"Idempotency-Key": str(uuid4())}, json=payload)
        assert result.status_code == 201, result.text
        return result.json()

    desk = created(queue + "/counters", {"name": "Desk 1", "service_id": ids["service_id"]})
    member = c.get("/api/v1/staff/members", headers=owner)
    assert member.status_code == 200, member.text
    assigned = c.put(f"{queue}/counters/{desk['id']}/assignments/{member.json()[0]['user_id']}",
                     headers=owner, json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    slot = created("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(),
        "allocation": "walk_in", "published": False, "buffer_min": 0,
    })
    lane = created(queue + "/sessions", {"service_id": ids["service_id"]})
    path = queue + "/sessions/" + lane["id"]
    token = created(path + "/tokens", {})
    token_path = f"{path}/tokens/{token['id']}/reference"
    assert c.post(token_path).status_code == 401
    assert c.post(token_path, headers=other).status_code == 404
    assert c.post(token_path, headers=customer | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    printed = c.post(token_path, headers=owner)
    assert printed.status_code == 200, printed.text
    assert printed.headers["Cache-Control"] == "no-store"
    assert printed.headers["Referrer-Policy"] == "no-referrer"
    reference = printed.json()["reference"]
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", reference)
    assert c.post(token_path, headers=owner).json() == {"reference": reference}

    auth = {"Authorization": "Ticket " + reference}
    for headers in ({}, {"Authorization": "Ticket A"}, {"Authorization": "Ticket " + "A"*43},
                    {"Authorization": "Bearer " + reference}):
        response = c.get(PUBLIC, headers=headers)
        assert response.status_code == 404
        assert response.headers["Cache-Control"] == "no-store"
    assert c.get(PUBLIC, params={"reference": reference}).status_code == 404
    assert c.post(path + "/tokens", headers=auth | {"Idempotency-Key": str(uuid4())}, json={}).status_code == 401
    assert c.get("/api/v1/kiosk", headers={"Authorization": "Kiosk " + reference}).status_code == 404
    assert c.get("/api/v1/waiting-room", headers={"Authorization": "Display " + reference}).status_code == 404
    assert c.post(PUBLIC, headers=auth).status_code == 405

    def expect(status: str) -> None:
        result = c.get(PUBLIC, headers=auth | {"X-Tenant-ID": other["X-Tenant-ID"]})
        assert result.status_code == 200, result.text
        assert result.headers["Cache-Control"] == "no-store"
        assert result.headers["Referrer-Policy"] == "no-referrer"
        assert result.json() == {"token_number": token["token_number"], "business_date": lane["business_date"],
                                 "status": status}

    expect("waiting")
    with Session(c.app.state.engine) as db:
        digest = db.scalar(select(LiveQueueToken.ticket_reference_digest).where(
            LiveQueueToken.token_number == token["token_number"],
            LiveQueueToken.tenant_id == UUID(owner["X-Tenant-ID"])))
        assert digest is not None and digest != reference and len(digest) == 64
    called = created(path + "/call-next", {
        "counter_id": desk["id"], "slot_id": slot["id"], "expected_token_id": token["id"],
        "expected_version": token["version"],
    })
    expect("called")
    change = "/api/v1/schedule/reception-bookings/" + called["id"]

    version = called["version"]
    if transfer:
        relief = created(queue + "/counters", {"name": "Relief desk", "service_id": ids["service_id"]})
        assigned = c.put(f"{queue}/counters/{relief['id']}/assignments/{member.json()[0]['user_id']}",
                         headers=owner, json={"assigned": True})
        assert assigned.status_code == 200, assigned.text
        for action, status, extra in (
            ("hold_call", "held", {}),
            ("transfer_call", "held", {"target_counter_id": relief["id"]}),
            ("resume_call", "called", {}),
        ):
            update = c.patch(change, headers=owner, json={"action": action, "expected_version": version, **extra})
            assert update.status_code == 200, update.text
            current = update.json()
            version = current["version"]
            assert (current["id"], current["slot"]["id"], current["token_number"]) == (
                called["id"], slot["id"], token["token_number"],
            )
            expect(status)
        assert current["counter_id"] == relief["id"]

    class ShiftClock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    with monkeypatch.context() as scoped:
        ShiftClock.stamp = now + timedelta(minutes=21)
        scoped.setattr(schedule_api, "datetime", ShiftClock)
        result = c.patch(change, headers=owner, json={"action": "start", "expected_version": version})
        assert result.status_code == 200, result.text
        expect("serving")
        result = c.patch(change, headers=owner, json={"action": "complete", "expected_version": result.json()["version"]})
        assert result.status_code == 200, result.text
        expect("completed")
    with monkeypatch.context() as scoped:
        ShiftClock.stamp = now + timedelta(days=1)
        scoped.setattr(ticket_reference_api, "datetime", ShiftClock)
        assert c.get(PUBLIC, headers=auth).status_code == 404
        assert c.post(token_path, headers=owner).status_code == 404
    assert c.patch(path, headers=owner, json={"action": "close", "expected_version": 1}).status_code == 200
    assert c.get(PUBLIC, headers=auth).status_code == 404
    assert c.post(token_path, headers=owner).status_code == 404


def test_kiosk_retries_and_staff_reprint_reuse_ticket(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    lane = c.post("/api/v1/queue/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201, lane.text
    path = "/api/v1/queue/sessions/" + lane.json()["id"]
    grant = c.post(path + "/kiosk", headers=owner)
    assert grant.status_code == 200, grant.text
    auth = {"Authorization": "Kiosk " + grant.json()["kiosk_key"], "Idempotency-Key": str(uuid4())}
    issued = c.post("/api/v1/kiosk/check-in", headers=auth, json={})
    assert issued.status_code == 201, issued.text
    retried = c.post("/api/v1/kiosk/check-in", headers=auth, json={})
    assert retried.status_code == 201 and retried.json() == issued.json()
    waiting = c.get(path + "/tokens", headers=owner).json()
    assert len(waiting) == 1
    token_path = path + "/tokens/" + waiting[0]["id"]
    reference = issued.json()["reference"]
    assert c.post(token_path + "/reference", headers=owner).json() == {"reference": reference}
    ticket = {"Authorization": "Ticket " + reference}
    assert c.get(PUBLIC, headers=ticket).json()["status"] == "waiting"
    stopped = c.delete(path + "/kiosk", headers=owner)
    assert stopped.status_code == 200, stopped.text
    assert c.post("/api/v1/kiosk/check-in", headers=auth, json={}).status_code == 404
    # Kiosk control has been revoked; the attendee retains the read-only printed ticket.
    assert c.get(PUBLIC, headers=ticket).json()["status"] == "waiting"
    cancel = c.patch(token_path + "/cancel", headers=owner, json={"expected_version": waiting[0]["version"]})
    assert cancel.status_code == 200, cancel.text
    assert c.get(PUBLIC, headers=ticket).json()["status"] == "cancelled"
