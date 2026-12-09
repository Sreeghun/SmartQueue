"""One bounded queue priority may never preempt an appointment or repeatedly bypass a waiting head."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import LiveQueueToken, WorkspaceAudit
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_audited_priority_cannot_bypass_the_head_twice_or_take_an_appointment(schedule_client: TestClient) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    timezone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=timezone)
    manager = _member(c, owner, "manager")
    reception = _member(c, owner, "receptionist")
    outsider, _ = setup(c)
    customer = login(c)

    def request(path: str, data: dict[str, object], headers: dict[str, str] = owner):
        return c.post(path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=data)

    def create(path: str, data: dict[str, object], headers: dict[str, str] = owner) -> dict:
        result = request(path, data, headers)
        assert result.status_code == 201, result.text
        return result.json()

    root = "/api/v1/queue"
    lane = create(root + "/sessions", {"service_id": ids["service_id"]})
    path = f"{root}/sessions/{lane['id']}"
    first, second, third = [create(path + "/tokens", {}) for _ in range(3)]
    counter = create(root + "/counters", {"name": "Test station", "service_id": ids["service_id"]})
    owner_id = next(x["user_id"] for x in c.get(root + "/counter-staff", headers=owner).json() if x["role"] == "owner")
    assert c.put(f"{root}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                 json={"assigned": True}).status_code == 200
    slots = [create("/api/v1/schedule/slots", ids | {"starts_at": (now + timedelta(minutes=20+i*40)).isoformat(),
              "buffer_min": 0, "allocation": kind, "published": kind == "appointment"})
             for i, kind in enumerate(("walk_in", "appointment", "walk_in"))]
    booked = create("/api/v1/schedule/bookings", {"slot_id": slots[1]["id"]}, customer)

    def prioritize(target: dict, head: dict, actor: dict = manager, reason: str = "accessibility_support"):
        return c.patch(f"{path}/tokens/{target['id']}/priority", headers=actor, json={
            "expected_head_id": head["id"], "expected_head_version": head["version"],
            "expected_version": target["version"], "reason": reason,
        })

    assert prioritize(second, first, reception).status_code == 403
    assert prioritize(second, first, outsider).status_code == 404
    assert prioritize(second, first, reason="clinical_urgency").status_code == 422
    assert c.patch(path, headers=owner, json={"action": "pause", "expected_version": 1}).status_code == 200
    assert prioritize(second, first).json()["code"] == "QUEUE_NOT_DISPATCHABLE"
    assert c.patch(path, headers=owner, json={"action": "resume", "expected_version": 2}).status_code == 200

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda target: prioritize(target, first), (second, third)))
    assert sorted(result.status_code for result in results) == [200, 409]
    promoted = next(result.json() for result in results if result.status_code == 200)
    remaining = next(row for row in (second, third) if row["id"] != promoted["id"])
    assert promoted["priority_pending"] is True
    ordered = c.get(path + "/tokens", headers=owner).json()
    assert [row["id"] for row in ordered] == [promoted["id"], first["id"], remaining["id"]]
    protected_head = ordered[1]
    assert protected_head["priority_bypassed"] is True
    assert protected_head["version"] == first["version"] + 1
    assert c.get(path + "/fairness", headers=owner).json()["next_is_priority"] is True
    assert c.get(root + "/my-counters", headers=owner).json()[0]["next_token"]["id"] == promoted["id"]
    further = prioritize(remaining, promoted)
    assert (further.status_code, further.json()["code"]) == (409, "PRIORITY_UNAVAILABLE")

    def call(token: dict, slot: dict):
        return request(path + "/call-next", {"counter_id": counter["id"], "slot_id": slot["id"],
            "expected_token_id": token["id"], "expected_version": token["version"]})

    stale = call(first, slots[0])
    assert (stale.status_code, stale.json()["code"]) == (409, "QUEUE_CHANGED")
    invalid = call(promoted, slots[1])
    assert (invalid.status_code, invalid.json()["code"]) == (409, "WALK_IN_RESERVE_REQUIRED")
    called = call(promoted, slots[0])
    assert called.status_code == 201, called.text
    assert called.json()["token_number"] == promoted["token_number"]
    further = prioritize(remaining, protected_head)
    assert (further.status_code, further.json()["code"]) == (409, "PRIORITY_UNAVAILABLE")
    assert c.get(path + "/fairness", headers=owner).json()["next_is_priority"] is False
    assert c.get(root + "/my-counters", headers=owner).json()[0]["next_token"]["id"] == first["id"]
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [booked]

    with Session(c.app.state.engine) as db:
        audit = db.scalars(select(WorkspaceAudit).where(WorkspaceAudit.tenant_id == UUID(owner["X-Tenant-ID"]),
                          WorkspaceAudit.action == "waiting_token_prioritized")).all()
        assert len(audit) == 1
        assert audit[0].subject_id == UUID(promoted["id"])
        assert audit[0].detail == {"session_id": lane["id"], "bypassed_token_id": first["id"],
            "reason": "accessibility_support", "target_version": promoted["version"], "head_version": protected_head["version"]}
        row = db.get(LiveQueueToken, UUID(promoted["id"]))
        assert row is not None and row.priority_pending is False and row.queue_order == row.token_number

def test_wait_guard_uses_exact_cutoff_and_measured_rejoin_time() -> None:
    from app.queue_fairness import priority_wait_guard

    now = datetime.now(UTC)
    token = LiveQueueToken(token_number=1, queue_order=1, created_at=now - timedelta(minutes=30))
    assert priority_wait_guard(token, now) == "long_wait"
    assert priority_wait_guard(token, now - timedelta(microseconds=1)) is None
    token.queue_order = 3
    assert priority_wait_guard(token, now) == "wait_unknown"
    token.rejoined_at = now - timedelta(minutes=1)
    assert priority_wait_guard(token, now) is None
    token.rejoined_at = now + timedelta(minutes=1)
    assert priority_wait_guard(token, now) == "wait_unknown"


def test_priority_rechecks_wait_at_write_time_and_keeps_long_waiting_head(schedule_client: TestClient) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")

    def create(path: str, body=None) -> dict:
        result = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=body)
        assert result.status_code == 201, result.text
        return result.json()

    lane = create("/api/v1/queue/sessions", {"service_id": ids["service_id"]})
    path = f"/api/v1/queue/sessions/{lane['id']}"
    head = create(path + "/tokens")
    later = create(path + "/tokens")
    assert "priority_wait_guard" not in c.get(path + "/tokens", headers=owner).json()[0]
    with Session(c.app.state.engine) as db:
        row = db.get(LiveQueueToken, UUID(head["id"]))
        assert row is not None
        row.created_at = now - timedelta(minutes=30)
        db.commit()
    request = {"expected_head_id": head["id"], "expected_head_version": head["version"],
               "expected_version": later["version"], "reason": "service_recovery"}
    denied = c.patch(f"{path}/tokens/{later['id']}/priority", headers=owner, json=request)
    assert denied.status_code == 409 and denied.json()["code"] == "QUEUE_HEAD_WAIT_PROTECTED"
    rows = c.get(path + "/tokens", headers=owner).json()
    assert rows == [head | {"priority_wait_guard": "long_wait"}, later]
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert not any(row["action"] == "waiting_token_prioritized" for row in audit)
    counter = create("/api/v1/queue/counters", {"name": "Fairness test counter", "service_id": ids["service_id"]})
    actor = next(row["user_id"] for row in c.get("/api/v1/queue/counter-staff", headers=owner).json()
                 if row["role"] == "owner")
    scope = f"/api/v1/queue/counters/{counter['id']}/assignments/{actor}"
    assert c.put(scope, headers=owner, json={"assigned": True}).status_code == 200
    reserve = create("/api/v1/schedule/slots", ids | {"starts_at": (now+timedelta(minutes=10)).isoformat(),
                     "allocation": "walk_in", "published": False, "buffer_min": 0})
    called = create(path + "/call-next", {"counter_id": counter["id"], "slot_id": reserve["id"],
                    "expected_token_id": head["id"], "expected_version": head["version"]})
    assert called["token_number"] == head["token_number"]
    assert c.get(path + "/tokens", headers=owner).json() == [later]
