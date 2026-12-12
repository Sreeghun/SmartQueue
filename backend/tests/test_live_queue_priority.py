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


def test_cancelled_priority_returns_protected_head_without_changing_neighboring_lane(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    manager = _member(c, owner, "manager")
    desk = _member(c, owner, "receptionist")
    queue = "/api/v1/queue"

    def create(path: str, data: dict) -> dict:
        response = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=data)
        assert response.status_code == 201, response.text
        return response.json()

    adjacent_service = create("/api/v1/services", {"name": "Neighboring service", "duration_min": 30, "capacity": 1})
    own_session, adjacent_session = [
        create(queue + "/sessions", {"service_id": service})["id"]
        for service in (ids["service_id"], adjacent_service["id"])
    ]
    lane = f"{queue}/sessions/{own_session}"
    adjacent = f"{queue}/sessions/{adjacent_session}/tokens"
    token_path = lane + "/tokens"
    head, selected, next_waiting, last = [create(token_path, {}) for _ in range(4)]
    neighboring = [create(adjacent, {}) for _ in range(2)]
    counter = create(queue + "/counters", {"name": "Priority review desk", "service_id": ids["service_id"]})
    people = c.get(queue + "/counter-staff", headers=owner).json()
    operator = next(person["user_id"] for person in people if person["role"] == "owner")
    assigned = c.put(f"{queue}/counters/{counter['id']}/assignments/{operator}", headers=owner,
                     json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    reserve = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(),
        "allocation": "walk_in", "buffer_min": 0,
    })

    def promote(target: dict, current_head: dict):
        return c.patch(f"{token_path}/{target['id']}/priority", headers=manager, json={
            "expected_head_id": current_head["id"], "expected_head_version": current_head["version"],
            "expected_version": target["version"], "reason": "accessibility_support",
        })

    promoted = promote(selected, head)
    assert promoted.status_code == 200, promoted.text
    priority = promoted.json()
    assert priority["priority_pending"] is True
    ordered = c.get(token_path, headers=desk).json()
    protected = ordered[1]
    assert (protected["id"], protected["priority_bypassed"]) == (head["id"], True)
    cancelled = c.patch(f"{token_path}/{selected['id']}/cancel", headers=desk,
                        json={"expected_version": priority["version"]})
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled" and cancelled.json()["priority_pending"] is False
    assert c.get(token_path, headers=desk).json() == [protected, next_waiting, last]
    assert c.get(lane + "/fairness", headers=desk).json()["next_is_priority"] is False
    retry = promote(last, protected)
    assert retry.status_code == 409 and retry.json()["code"] == "PRIORITY_UNAVAILABLE", retry.text
    assert c.get(adjacent, headers=desk).json() == neighboring

    called = create(lane + "/call-next", {
        "counter_id": counter["id"], "slot_id": reserve["id"],
        "expected_token_id": protected["id"], "expected_version": protected["version"],
    })
    assert called["token_number"] == head["token_number"]
    assert c.get(token_path, headers=desk).json() == [next_waiting, last]
    promoted_next = promote(last, next_waiting)
    assert promoted_next.status_code == 200 and promoted_next.json()["priority_pending"] is True, promoted_next.text
    assert [row["id"] for row in c.get(token_path, headers=desk).json()] == [last["id"], next_waiting["id"]]
    assert c.get(adjacent, headers=desk).json() == neighboring


def test_pause_keeps_reviewed_priority_pending_but_never_calls_it(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    manager = _member(c, owner, "manager")
    customer = login(c)
    queue = "/api/v1/queue"
    schedule = "/api/v1/schedule"

    def create(path: str, data: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=data)
        assert response.status_code == 201, response.text
        return response.json()

    session = create(queue + "/sessions", {"service_id": ids["service_id"]})
    lane = f"{queue}/sessions/{session['id']}"
    tokens = lane + "/tokens"
    first, chosen, last = [create(tokens, {}) for _ in range(3)]
    counter = create(queue + "/counters", {"name": "Paused priority desk", "service_id": ids["service_id"]})
    owner_id = next(person["user_id"] for person in c.get(queue + "/counter-staff", headers=owner).json()
                    if person["role"] == "owner")
    assigned = c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}",
                     headers=owner, json={"assigned": True})
    assert assigned.status_code == 200, assigned.text

    reserve = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=15)).isoformat(), "allocation": "walk_in", "buffer_min": 0,
    })
    reserved_slot = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=60)).isoformat(), "published": True, "buffer_min": 0,
    })
    appointment = create(schedule + "/bookings", {"slot_id": reserved_slot["id"]}, customer)

    def promote(target: dict, head: dict):
        return c.patch(f"{tokens}/{target['id']}/priority", headers=manager, json={
            "expected_head_id": head["id"], "expected_head_version": head["version"],
            "expected_version": target["version"], "reason": "accessibility_support",
        })

    marked = promote(chosen, first)
    assert marked.status_code == 200 and marked.json()["priority_pending"], marked.text
    priority = marked.json()
    ordered = c.get(tokens, headers=owner).json()
    assert [entry["id"] for entry in ordered] == [chosen["id"], first["id"], last["id"]]
    protected = ordered[1]
    assert protected["priority_bypassed"] is True

    pause = c.patch(lane, headers=owner, json={"action": "pause", "expected_version": session["version"]})
    assert pause.status_code == 200 and pause.json()["status"] == "paused", pause.text
    guidance = c.get(lane + "/fairness", headers=owner).json()
    assert guidance["next_is_priority"] is True and guidance["dispatch_guidance"]["state"] == "queue_not_open"
    call = lane + "/call-next"
    headers = owner | {"Idempotency-Key": uuid4().hex}
    request = {"counter_id": counter["id"], "slot_id": reserve["id"],
               "expected_token_id": priority["id"], "expected_version": priority["version"]}
    blocked = c.post(call, headers=headers, json=request)
    assert blocked.status_code == 409 and blocked.json()["code"] == "QUEUE_NOT_DISPATCHABLE", blocked.text
    assert c.get(tokens, headers=owner).json() == ordered
    assert c.get(queue + "/my-counters", headers=owner).json()[0]["active"] is None

    resumed = c.patch(lane, headers=owner, json={"action": "resume", "expected_version": pause.json()["version"]})
    assert resumed.status_code == 200 and resumed.json()["status"] == "open", resumed.text
    assert c.get(tokens, headers=owner).json() == ordered
    assert c.get(queue + "/my-counters", headers=owner).json()[0]["active"] is None
    dispatched = c.post(call, headers=headers, json=request)
    assert dispatched.status_code == 201 and dispatched.json()["token_number"] == chosen["token_number"], dispatched.text
    repeated = c.post(call, headers=headers, json=request)
    assert repeated.status_code == 201 and repeated.json() == dispatched.json()
    assert c.get(tokens, headers=owner).json() == [protected, last]
    denied = promote(last, protected)
    assert denied.status_code == 409 and denied.json()["code"] == "PRIORITY_UNAVAILABLE", denied.text
    assert c.get(schedule + "/bookings", headers=customer).json() == [appointment]
