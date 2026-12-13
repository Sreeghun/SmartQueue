"""A realistic service shift against the API and disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import live_queue_api, queue_fairness, schedule_api
from app.models import LiveQueueToken, Tenant, WorkspaceAudit

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_shift_competing_counters_customer_booking_and_missed_call(schedule_client: TestClient,
                                                               monkeypatch: pytest.MonkeyPatch) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    base = "/api/v1/queue"
    tenant = owner["X-Tenant-ID"]

    def post(path: str, data: dict, actor: dict = owner):
        return c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=data)

    def created(path: str, data: dict) -> dict:
        response = post(path, data)
        assert response.status_code == 201, response.text
        return response.json()

    staff, counters = [], []
    for i in range(2):
        identity = {"channel": "email", "identifier": f"operator{i}+{uuid4().hex}@example.com"}
        invite = created("/api/v1/staff/invitations", identity | {"role": "counter_staff"})
        challenge = c.post("/api/v1/auth/register", json=identity)
        assert challenge.status_code == 202
        verified = c.post("/api/v1/auth/verify-otp", json={
            "challenge_id": challenge.json()["challenge_id"], "code": "640625"})
        assert verified.status_code == 200
        actor = {"Authorization": "Bearer "+verified.json()["access_token"], "X-Tenant-ID": tenant}
        assert post(f"/api/v1/account/invitations/{invite['id']}/accept", {}, actor).status_code == 200
        desk = created(base+"/counters", {"name": f"Desk {i+1}", "service_id": ids["service_id"]})["id"]
        member = verified.json()["user_id"]
        assert c.put(f"{base}/counters/{desk}/assignments/{member}", headers=owner,
                     json={"assigned": True}).status_code == 200
        staff.append(actor)
        counters.append(desk)

    reserves = [created("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20 + i*40)).isoformat(), "allocation": typ,
        "published": typ == "appointment", "buffer_min": 0,
    })["id"] for i, typ in enumerate(("walk_in", "appointment", "walk_in"))]
    lane = created(base+"/sessions", {"service_id": ids["service_id"]})
    path = base+f"/sessions/{lane['id']}"
    first, second = [created(path+"/tokens", {}) for _ in range(2)]
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(update(LiveQueueToken).where(LiveQueueToken.id == UUID(first["id"]))
                   .values(created_at=now-timedelta(minutes=10)))

    first_attempt_keys = [uuid4().hex for _ in range(2)]

    def command(index: int, token: dict, slot: str, *, key: str | None = None):
        return c.post(path + "/call-next", headers=staff[index] | {"Idempotency-Key": key or uuid4().hex},
                      json={"counter_id": counters[index], "slot_id": slot, "expected_token_id": token["id"],
                            "expected_version": token["version"]})

    with ThreadPoolExecutor(max_workers=3) as pool:
        pending = [pool.submit(command, i, first, reserves[0], key=first_attempt_keys[i]) for i in range(2)]
        appt = pool.submit(post, "/api/v1/schedule/bookings", {"slot_id": reserves[1]}, customer)
        results = [p.result() for p in pending]
        appointment = appt.result()
    assert appointment.status_code == 201, appointment.text
    assert sorted(result.status_code for result in results) == [201, 409]
    winner = next(i for i,result in enumerate(results) if result.status_code == 201)
    loser = 1 - winner
    called = results[winner].json()
    change = f"/api/v1/schedule/reception-bookings/{called['id']}"
    skip = {"action": "skip", "expected_version": 1, "skip_reason": "not_present"}
    assert c.patch(change, headers=staff[loser], json=skip).status_code == 403
    assert c.patch(f"/api/v1/schedule/reception-bookings/{appointment.json()['id']}",
                   headers=owner, json=skip).status_code == 409
    assert c.patch(change, headers=staff[winner], json={"action": "skip", "expected_version": 1}).status_code == 422
    parked = c.patch(change, headers=staff[winner], json=skip)
    assert parked.status_code == 200 and parked.json()["status"] == "skipped", parked.text
    assert c.patch(change, headers=staff[winner], json=skip).status_code == 409
    assert c.get(base+"/my-counters", headers=staff[winner]).json()[0]["active"] is None
    assert c.get(path+"/skipped-tokens", headers=staff[loser]).status_code == 403
    listing = c.get(path+"/skipped-tokens", headers=owner).json()
    assert [t["id"] for t in listing] == [first["id"]]
    rejoin_path = path+f"/tokens/{first['id']}/rejoin"
    assert listing[0]["rejoin_block"] is None
    policy_path = base+"/walk-in-rejoin-policy"
    assert c.get(policy_path, headers=staff[loser]).status_code == 403
    assert c.get(policy_path, headers=owner).json() == {"window_minutes": None, "version": 1}
    for invalid in (1, "15", True, 121):
        assert c.put(policy_path, headers=owner, json={"window_minutes": invalid, "expected_version": 1}).status_code == 422
    saved_policy = c.put(policy_path, headers=owner, json={"window_minutes": 5, "expected_version": 1})
    assert saved_policy.json() == {"window_minutes": 5, "version": 2}
    assert c.put(policy_path, headers=owner, json={"window_minutes": 0, "expected_version": 1}).status_code == 409

    with Session(c.app.state.engine) as db:
        persisted = db.get(LiveQueueToken, UUID(first["id"]))
        assert persisted is not None and persisted.skipped_at is not None
        cutoff = persisted.skipped_at + timedelta(minutes=5)

    class RejoinClock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(live_queue_api, "datetime", RejoinClock)
        RejoinClock.stamp = cutoff - timedelta(microseconds=1)
        before_cutoff, = c.get(path+"/skipped-tokens", headers=owner).json()
        assert before_cutoff["rejoin_block"] is None
        RejoinClock.stamp = cutoff
        missed_rows = c.get(path+"/skipped-tokens", headers=owner).json()
        assert missed_rows[0]["rejoin_block"] == "window_expired"
        late = c.patch(rejoin_path, headers=owner, json={"expected_version": listing[0]["version"]})
        assert (late.status_code, late.json()["code"]) == (409, "REJOIN_WINDOW_CLOSED")
        still_missed, = c.get(path+"/skipped-tokens", headers=owner).json()
        assert still_missed["version"] == before_cutoff["version"]
        assert still_missed["token_number"] == before_cutoff["token_number"]
        assert [t["id"] for t in c.get(path+"/tokens", headers=owner).json()] == [second["id"]]
    assert c.put(policy_path, headers=owner, json={"window_minutes": 0, "expected_version": 2}).status_code == 200
    disabled = c.patch(rejoin_path, headers=owner, json={"expected_version": listing[0]["version"]})
    assert (disabled.status_code, disabled.json()["code"]) == (409, "REJOIN_DISABLED")
    assert c.get(path+"/skipped-tokens", headers=owner).json()[0]["rejoin_block"] == "disabled"
    assert c.put(policy_path, headers=owner, json={"window_minutes": 5, "expected_version": 3}).status_code == 200
    assert c.patch(rejoin_path, headers=owner, json={"expected_version": 1}).status_code == 409
    class MeasuredRejoinClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(seconds=20)).astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(live_queue_api, "datetime", MeasuredRejoinClock)
        joined = c.patch(rejoin_path, headers=owner, json={"expected_version": listing[0]["version"]})
    assert joined.status_code == 200, joined.text
    assert joined.json()["token_number"] == first["token_number"]
    assert [t["id"] for t in c.get(path+"/tokens", headers=owner).json()] == [second["id"], first["id"]]
    assert command(loser, joined.json(), reserves[2]).status_code == 409
    following = command(winner, second, reserves[0])
    assert following.status_code == 201, following.text
    class MetricsClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(minutes=4, seconds=10)).astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(queue_fairness, "datetime", MetricsClock)
        metrics = c.get(path+"/fairness", headers=owner)
        assert metrics.status_code == 200, metrics.text
        assert metrics.json()["waiting_count"] == 1
        assert metrics.json()["fifo_head_rejoined"] is True
        assert metrics.json()["fifo_head_wait_minutes"] == 3
        assert metrics.json()["oldest_issued_minutes"] == 14
    recalled = command(loser, joined.json(), reserves[2])
    assert recalled.status_code == 201, recalled.text
    assert (recalled.json()["id"], recalled.json()["token_number"]) == (called["id"], first["token_number"])
    assert recalled.json()["version"] == 3 and recalled.json()["counter_id"] == counters[loser]

    # A delayed exact retry from the first counter returns that command's
    # original receipt, but cannot move the rejoined guest back to that counter.
    original_retry = command(winner, first, reserves[0], key=first_attempt_keys[winner])
    assert original_retry.status_code == 201 and original_retry.json() == called, original_retry.text
    waiting = c.get(path + "/tokens", headers=owner)
    assert waiting.status_code == 200 and waiting.json() == [], waiting.text
    counter_visits = []
    for operator in staff:
        response = c.get(base + "/my-counters", headers=operator)
        assert response.status_code == 200, response.text
        counter_visits.append(response.json()[0]["active"]["id"])
    assert counter_visits[winner] == following.json()["id"]
    assert counter_visits[loser] == recalled.json()["id"]
    assert c.patch(change, headers=staff[winner], json=skip | {"expected_version": 3}).status_code == 403

    class ShiftClock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    with monkeypatch.context() as scoped:
        ShiftClock.stamp = now + timedelta(minutes=21)
        scoped.setattr(schedule_api, "datetime", ShiftClock)
        second_path = f"/api/v1/schedule/reception-bookings/{following.json()['id']}"
        assert c.patch(second_path, headers=staff[winner],
                       json={"action": "start", "expected_version": 1}).status_code == 200
        ShiftClock.stamp = now + timedelta(minutes=50)
        assert c.patch(second_path, headers=staff[winner],
                       json={"action": "complete", "expected_version": 2}).status_code == 200
    assert c.patch(change, headers=staff[loser], json=skip | {"expected_version": 3}).status_code == 200
    assert c.patch(rejoin_path, headers=owner, json={"expected_version": 6}).status_code == 409
    assert c.get(path+"/skipped-tokens", headers=owner).json()[0]["rejoin_block"] == "already_rejoined"
    close = path+f"/tokens/{first['id']}/close-missed"
    assert c.patch(close, headers=staff[loser], json={"expected_version": 6}).status_code == 403
    reference = c.post(path+f"/tokens/{first['id']}/reference", headers=owner)
    assert reference.status_code == 200
    ticket = {"Authorization": "Ticket " + reference.json()["reference"]}
    assert c.get("/api/v1/ticket-status", headers=ticket).json()["status"] == "skipped"
    missed = c.patch(close, headers=owner, json={"expected_version": 6})
    assert missed.status_code == 200 and missed.json()["status"] == "cancelled"
    assert missed.json()["token_number"] == first["token_number"]
    assert c.get("/api/v1/ticket-status", headers=ticket).json() == {
        "status": "cancelled", "token_number": first["token_number"], "business_date": lane["business_date"],
    }
    assert c.patch(close, headers=owner, json={"expected_version": 6}).status_code == 409
    assert c.patch(change, headers=staff[loser], json={"action": "start", "expected_version": 4}).status_code == 409
    assert c.get(path+"/skipped-tokens", headers=owner).json() == []
    assert c.patch(path, headers=owner, json={"action": "close", "expected_version": 1}).status_code == 200
    history = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "waiting_token_missed_closed" for row in history) == 1
    assert any(row["action"] == "waiting_token_called" and row["detail"].get("previous_slot_id") == reserves[0]
               and row["detail"].get("slot_id") == reserves[2] for row in history)
    assert c.get("/api/v1/schedule/bookings", headers=customer).json()[0]["status"] == "confirmed"


def test_close_missed_call_and_rejoin_are_mutually_exclusive(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    outsider, _ = setup(c)
    root = "/api/v1/queue/sessions"
    lane = c.post(root, headers=owner, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201
    path = f"{root}/{lane.json()['id']}"
    def issue() -> dict:
        response = c.post(f"{path}/tokens", headers=owner | {"Idempotency-Key": uuid4().hex})
        assert response.status_code == 201
        return response.json()
    target, next_in_line = issue(), issue()
    prefix = f"{path}/tokens/{target['id']}"
    close = f"{prefix}/close-missed"
    assert c.patch(close, headers=owner, json={"expected_version": 1}).status_code == 409
    assert c.patch(close, headers=outsider, json={"expected_version": 1}).status_code == 404
    engine = c.app.state.engine
    with engine.begin() as conn:
        conn.execute(update(LiveQueueToken).where(
            LiveQueueToken.id == UUID(target["id"]), LiveQueueToken.tenant_id == UUID(owner["X-Tenant-ID"]),
        ).values(status="skipped", version=2))
    assert c.patch(close, headers=owner, json={"expected_version": 1}).status_code == 409

    # Kolkata rolls over at 18:30 UTC. The old lane is still open, and UTC
    # hasn't changed date, but the missed token must no longer be rejoinable.
    business_day = date.fromisoformat(lane.json()["business_date"])
    rollover = datetime.combine(business_day, time(18, 30), UTC)

    class LocalMidnightClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return rollover.astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(live_queue_api, "datetime", LocalMidnightClock)
        late = c.patch(f"{prefix}/rejoin", headers=owner, json={"expected_version": 2})
        assert (late.status_code, late.json()["code"]) == (409, "QUEUE_NOT_REJOINABLE")
        missed, = c.get(f"{path}/skipped-tokens", headers=owner).json()
        assert (missed["id"], missed["token_number"], missed["version"], missed["rejoin_block"]) == (
            target["id"], target["token_number"], 2, "inactive_queue",
        )
        assert [row["id"] for row in c.get(f"{path}/tokens", headers=owner).json()] == [next_in_line["id"]]

    def resolve(endpoint: str):
        return c.patch(endpoint, headers=owner, json={"expected_version": 2})

    with ThreadPoolExecutor(max_workers=2) as pool:
        closed, rejoined = pool.map(resolve, (close, f"{prefix}/rejoin"))
    assert sorted([closed.status_code, rejoined.status_code]) == [200, 409]
    remaining = c.get(f"{path}/tokens", headers=owner).json()
    assert remaining[0]["id"] == next_in_line["id"]
    assert len(remaining) == (1 if closed.is_success else 2)
    assert c.get(f"{path}/skipped-tokens", headers=owner).json() == []


def test_rejoin_cutoff_is_exclusive_and_legacy_timestamps_are_not_invented() -> None:
    missed = datetime(2030, 1, 1, 10, tzinfo=UTC)
    token = LiveQueueToken(token_number=42, queue_order=42, skipped_at=missed)
    policy = live_queue_api.RejoinPolicyView(window_minutes=5)
    assert live_queue_api.rejoin_block(token, policy, missed + timedelta(minutes=5), active=True) == "window_expired"
    almost = missed + timedelta(minutes=5, microseconds=-1)
    assert live_queue_api.rejoin_block(token, policy, almost, active=True) is None
    assert live_queue_api.rejoin_block(token, policy, almost, active=False) == "inactive_queue"
    token.skipped_at = None
    assert live_queue_api.rejoin_block(token, policy, almost, active=True) == "unknown_missed_time"
    assert live_queue_api.rejoin_block(token, live_queue_api.RejoinPolicyView(), almost, active=True) is None


def test_duplicate_staff_rejoin_uses_one_order_and_preserves_adjacent_lane(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    desk = _member(c, owner, "receptionist")
    base = "/api/v1/queue"

    def create(path: str, payload: dict) -> dict:
        response = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    service = create("/api/v1/services", {"name": "Adjacent service", "duration_min": 30, "capacity": 1})
    lane = create(base + "/sessions", {"service_id": ids["service_id"]})
    other = create(base + "/sessions", {"service_id": service["id"]})
    path = f"{base}/sessions/{lane['id']}"
    other_tokens = f"{base}/sessions/{other['id']}/tokens"
    counter = create(base + "/counters", {"name": "Assigned desk", "service_id": ids["service_id"]})
    owner_id = next(member["user_id"] for member in c.get(base + "/counter-staff", headers=owner).json()
                    if member["role"] == "owner")
    assert c.put(f"{base}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                 json={"assigned": True}).status_code == 200
    reserve = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(), "allocation": "walk_in",
        "published": False, "buffer_min": 0,
    })
    waiting = path + "/tokens"
    target, first, second = [create(waiting, {}) for _ in range(3)]
    adjacent = [create(other_tokens, {}) for _ in range(2)]
    called = create(path + "/call-next", {"counter_id": counter["id"], "slot_id": reserve["id"],
                                         "expected_token_id": target["id"], "expected_version": target["version"]})
    skipped = c.patch(f"/api/v1/schedule/reception-bookings/{called['id']}", headers=owner,
                      json={"action": "skip", "expected_version": 1, "skip_reason": "not_present"})
    assert skipped.status_code == 200, skipped.text
    assert c.put(base + "/walk-in-rejoin-policy", headers=owner,
                 json={"window_minutes": 5, "expected_version": 1}).status_code == 200
    missed, = c.get(path + "/skipped-tokens", headers=desk).json()
    tenant_id = UUID(owner["X-Tenant-ID"])
    with Session(c.app.state.engine) as db:
        org = db.get(Tenant, tenant_id)
        row = db.get(LiveQueueToken, UUID(target["id"]))
        assert org is not None and row is not None and row.skipped_at is not None
        original_allocation = org.last_booking_token
        just_eligible = row.skipped_at + timedelta(minutes=5, microseconds=-1)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return just_eligible.astimezone(tz)

    address = f"{waiting}/{target['id']}/rejoin"
    command = {"expected_version": missed["version"]}
    with monkeypatch.context() as scoped:
        scoped.setattr(live_queue_api, "datetime", Clock)
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(lambda actor: c.patch(address, headers=actor, json=command), (desk, owner)))
    assert sorted(result.status_code for result in results) == [200, 409]
    assert next(result.json()["code"] for result in results if result.status_code == 409) == "TOKEN_CHANGED"
    joined = next(result.json() for result in results if result.status_code == 200)
    assert (joined["id"], joined["token_number"], joined["version"]) == (
        target["id"], target["token_number"], missed["version"] + 1,
    )
    assert c.get(waiting, headers=owner).json() == [first, second, joined]
    assert c.get(other_tokens, headers=owner).json() == adjacent
    assert c.get(path + "/skipped-tokens", headers=desk).json() == []
    with Session(c.app.state.engine) as db:
        org = db.get(Tenant, tenant_id)
        row = db.get(LiveQueueToken, UUID(target["id"]))
        assert org is not None and row is not None
        assert org.last_booking_token == row.queue_order == original_allocation + 1
        assert row.rejoined_at == just_eligible


def test_local_midnight_requires_resolving_old_queue_before_new_lane(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    base = "/api/v1/queue"
    root = f"{base}/sessions"
    business_day = datetime.now(UTC).date() + timedelta(days=2)
    midnight = datetime.combine(business_day, time(18, 30), UTC)

    class Clock(datetime):
        stamp = midnight - timedelta(minutes=30)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(live_queue_api, "datetime", Clock)
    monkeypatch.setattr(schedule_api, "datetime", Clock)

    def post(path: str, data: dict):
        return c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=data)

    def create(path: str, data: dict) -> dict:
        reply = post(path, data)
        assert reply.status_code == 201, reply.text
        return reply.json()

    lane_payload = {"service_id": ids["service_id"]}
    old = create(root, lane_payload)
    assert old["business_date"] == business_day.isoformat()
    path = f"{root}/{old['id']}"
    counter = create(f"{base}/counters", {"name": "Evening desk", **lane_payload})
    owner_id = next(row["user_id"] for row in c.get(f"{base}/counter-staff", headers=owner).json()
                    if row["role"] == "owner")
    assert c.put(f"{base}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                 json={"assigned": True}).status_code == 200
    reserve = create("/api/v1/schedule/slots", ids | {
        "starts_at": (midnight - timedelta(minutes=20)).isoformat(), "allocation": "walk_in",
        "published": False, "buffer_min": 0,
    })
    missed_token, waiting_token = (create(f"{path}/tokens", {}) for _ in range(2))
    call = create(f"{path}/call-next", {
        "counter_id": counter["id"], "slot_id": reserve["id"], "expected_token_id": missed_token["id"],
        "expected_version": missed_token["version"],
    })
    assert c.put(f"{base}/walk-in-rejoin-policy", headers=owner,
                 json={"window_minutes": 5, "expected_version": 1}).status_code == 200

    Clock.stamp = midnight - timedelta(seconds=1)
    skipped = c.patch(f"/api/v1/schedule/reception-bookings/{call['id']}", headers=owner,
                      json={"action": "skip", "expected_version": call["version"], "skip_reason": "not_present"})
    assert skipped.status_code == 200, skipped.text
    [before] = c.get(f"{path}/skipped-tokens", headers=owner).json()
    assert before["id"] == missed_token["id"] and before["rejoin_block"] is None

    Clock.stamp = midnight
    blocked = c.patch(f"{path}/tokens/{missed_token['id']}/rejoin", headers=owner,
                      json={"expected_version": before["version"]})
    assert (blocked.status_code, blocked.json()["code"]) == (409, "QUEUE_NOT_REJOINABLE")
    [after] = c.get(f"{path}/skipped-tokens", headers=owner).json()
    assert after == before | {"rejoin_block": "inactive_queue"}
    (waiting,) = c.get(f"{path}/tokens", headers=owner).json()
    assert waiting == waiting_token | {"priority_wait_guard": "long_wait"}
    old_issue = post(f"{path}/tokens", {})
    assert (old_issue.status_code, old_issue.json()["code"]) == (409, "QUEUE_DAY_CHANGED")
    second = post(root, lane_payload)
    assert (second.status_code, second.json()["code"]) == (409, "QUEUE_SESSION_EXISTS")

    close_payload = {"action": "close", "expected_version": old["version"]}
    bad_close = c.patch(path, headers=owner, json=close_payload)
    assert (bad_close.status_code, bad_close.json()["code"]) == (409, "QUEUE_HAS_WAITING_TOKENS")
    resolved = c.patch(f"{path}/tokens/{waiting_token['id']}/cancel", headers=owner,
                       json={"expected_version": waiting_token["version"]})
    assert resolved.status_code == 200 and resolved.json()["status"] == "cancelled", resolved.text
    closed = c.patch(path, headers=owner, json=close_payload)
    assert closed.status_code == 200 and closed.json()["status"] == "closed", closed.text

    today = create(root, lane_payload)
    assert today["id"] != old["id"] and today["business_date"] == (business_day + timedelta(days=1)).isoformat()
    today_path = f"{root}/{today['id']}"
    assert c.get(f"{today_path}/tokens", headers=owner).json() == []
    first_today = create(f"{today_path}/tokens", {})
    assert first_today["token_number"] == waiting_token["token_number"] + 1
    [today_row] = c.get(f"{today_path}/tokens", headers=owner).json()
    assert {key: today_row[key] for key in first_today} == first_today
    assert c.get(f"{path}/tokens", headers=owner).json() == []
    assert c.get(f"{path}/skipped-tokens", headers=owner).json() == [after]


def test_rejoin_and_disabling_policy_are_serialized(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    desk = _member(c, owner, "receptionist")
    manager = _member(c, owner, "manager")
    base = "/api/v1/queue"
    policy = base + "/walk-in-rejoin-policy"
    lane = c.post(base + "/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201, lane.text
    path = f"{base}/sessions/{lane.json()['id']}"
    waiting = path + "/tokens"
    issued = [c.post(waiting, headers=owner | {"Idempotency-Key": uuid4().hex}) for _ in range(2)]
    assert all(result.status_code == 201 for result in issued)
    target, first = [result.json() for result in issued]
    # Set up a missed token; dispatch and the skip transition are covered in the full shift test above.
    token_id, tenant_id = UUID(target["id"]), UUID(owner["X-Tenant-ID"])
    with Session(c.app.state.engine) as db:
        tenant, row = db.get(Tenant, tenant_id), db.get(LiveQueueToken, token_id)
        assert tenant is not None and row is not None
        original_allocation = tenant.last_booking_token
        row.status, row.skipped_at = "skipped", datetime.now(UTC)
        row.version += 1
        db.commit()
    missed, = c.get(path + "/skipped-tokens", headers=desk).json()
    assert missed["id"] == target["id"] and missed["rejoin_block"] is None

    before = c.get(policy, headers=manager).json()
    disable = {"window_minutes": 0, "expected_version": before["version"]}
    assert c.put(policy, headers=desk, json=disable).status_code == 403
    address = f"{waiting}/{target['id']}/rejoin"
    command = {"expected_version": missed["version"]}
    with ThreadPoolExecutor(max_workers=2) as workers:
        saving = workers.submit(c.put, policy, headers=manager, json=disable)
        rejoining = workers.submit(c.patch, address, headers=desk, json=command)
        saved, joined = saving.result(), rejoining.result()
    assert saved.status_code == 200, saved.text
    after = {"window_minutes": 0, "version": before["version"] + 1}
    assert saved.json() == c.get(policy, headers=owner).json() == after
    rows = c.get(waiting, headers=desk).json()
    accepted = joined.status_code == 200
    if accepted:
        assert rows == [first, joined.json()]
        assert joined.json()["token_number"] == target["token_number"]
        assert joined.json()["version"] == missed["version"] + 1
        assert c.get(path + "/skipped-tokens", headers=desk).json() == []
    else:
        assert (joined.status_code, joined.json()["code"]) == (409, "REJOIN_DISABLED")
        assert rows == [first]
        assert c.get(path + "/skipped-tokens", headers=desk).json() == [missed | {"rejoin_block": "disabled"}]
        denied = c.patch(address, headers=desk, json=command)
        assert (denied.status_code, denied.json()["code"]) == (409, "REJOIN_DISABLED")

    with Session(c.app.state.engine) as db:
        tenant, row = db.get(Tenant, tenant_id), db.get(LiveQueueToken, token_id)
        assert tenant is not None and row is not None
        assert tenant.last_booking_token == original_allocation + int(accepted)
        assert (row.rejoined_at is not None) == accepted
        actions = db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.tenant_id == tenant_id,
            WorkspaceAudit.action.in_(("walk_in_rejoin_policy_updated", "waiting_token_rejoined")),
        )).all()
        updates = [event for event in actions if event.action == "walk_in_rejoin_policy_updated"]
        assert len(updates) == 1 and updates[0].detail == {"before": before, "after": after}
        returns = [event.subject_id for event in actions if event.action == "waiting_token_rejoined"]
        assert returns == ([token_id] if accepted else [])


@pytest.mark.parametrize("resume_concurrently", [False, True], ids=["rejoin-while-paused", "rejoin-during-resume"])
def test_missed_ticket_rejoins_paused_queue_without_reserving_a_slot(
    schedule_client: TestClient, resume_concurrently: bool,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    receptionist = _member(c, owner, "receptionist")
    base = "/api/v1/queue"

    def create(path: str, payload: dict) -> dict:
        result = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert result.status_code == 201, result.text
        return result.json()

    lane = create(base + "/sessions", {"service_id": ids["service_id"]})
    path = f"{base}/sessions/{lane['id']}"
    waiting = f"{path}/tokens"
    target, existing = [create(waiting, {}) for _ in range(2)]
    counter = create(base + "/counters", {"name": "Paused queue desk", "service_id": ids["service_id"]})
    members = c.get(base + "/counter-staff", headers=owner).json()
    owner_id = next(member["user_id"] for member in members if member["role"] == "owner")
    assignment = c.put(f"{base}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                       json={"assigned": True})
    assert assignment.status_code == 200, assignment.text
    reserve = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(), "allocation": "walk_in",
        "published": False, "buffer_min": 0,
    })

    def call_payload(token: dict) -> dict:
        return {"counter_id": counter["id"], "slot_id": reserve["id"],
                "expected_token_id": token["id"], "expected_version": token["version"]}

    call = f"{path}/call-next"
    called = create(call, call_payload(target))
    booking = f"/api/v1/schedule/reception-bookings/{called['id']}"
    skipped = c.patch(booking, headers=owner, json={
        "action": "skip", "expected_version": called["version"], "skip_reason": "not_present",
    })
    assert skipped.status_code == 200 and skipped.json()["status"] == "skipped", skipped.text
    paused = c.patch(path, headers=owner, json={"action": "pause", "expected_version": lane["version"]})
    assert paused.status_code == 200 and paused.json()["status"] == "paused", paused.text
    [missed] = c.get(f"{path}/skipped-tokens", headers=receptionist).json()
    assert missed["rejoin_block"] is None and missed["id"] == target["id"]

    def rejoin():
        return c.patch(f"{waiting}/{target['id']}/rejoin", headers=receptionist,
                       json={"expected_version": missed["version"]})

    def resume():
        return c.patch(path, headers=owner, json={"action": "resume", "expected_version": paused.json()["version"]})

    dispatch = owner | {"Idempotency-Key": uuid4().hex}

    def confirm_dispatch_blocked() -> None:
        blocked = c.post(call, headers=dispatch, json=call_payload(existing))
        assert (blocked.status_code, blocked.json()["code"]) == (409, "QUEUE_NOT_DISPATCHABLE"), blocked.text

    if resume_concurrently:
        from threading import Barrier

        confirm_dispatch_blocked()
        gate = Barrier(2, timeout=8)

        def simultaneous(operation):
            gate.wait()
            return operation()

        with ThreadPoolExecutor(max_workers=2) as pool:
            returned, reopening = pool.submit(simultaneous, rejoin), pool.submit(simultaneous, resume)
            rejoined, opened = returned.result(timeout=20), reopening.result(timeout=20)
    else:
        rejoined = rejoin()
        assert rejoined.status_code == 200, rejoined.text
        assert c.get(waiting, headers=owner).json() == [existing, rejoined.json()]
        confirm_dispatch_blocked()
        opened = resume()
    assert opened.status_code == 200 and opened.json()["status"] == "open", opened.text
    assert rejoined.status_code == 200, rejoined.text
    joined = rejoined.json()
    assert (joined["id"], joined["token_number"]) == (target["id"], target["token_number"])
    assert c.get(waiting, headers=owner).json() == [existing, joined]
    assert c.get(f"{path}/skipped-tokens", headers=receptionist).json() == []
    [station] = c.get(base + "/my-counters", headers=owner).json()
    assert station["active"] is None
    wrong_turn = c.post(call, headers=owner | {"Idempotency-Key": uuid4().hex}, json=call_payload(joined))
    assert wrong_turn.status_code == 409 and wrong_turn.json()["code"] == "QUEUE_CHANGED", wrong_turn.text
    next_call = c.post(call, headers=dispatch, json=call_payload(existing))
    assert next_call.status_code == 201, next_call.text
    assert (next_call.json()["token_number"], next_call.json()["slot"]["id"]) == (
        existing["token_number"], reserve["id"],
    )
    assert c.get(waiting, headers=owner).json() == [joined]


def test_rejoined_ticket_waits_for_existing_guest_after_counter_staff_changes(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    relief = _member(c, owner, "counter_staff")
    patient = login(c)
    queue, schedule = "/api/v1/queue", "/api/v1/schedule"
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)

    class Clock(datetime):
        stamp = start - timedelta(minutes=10)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    for module in (live_queue_api, schedule_api):
        monkeypatch.setattr(module, "datetime", Clock)

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    service = {"service_id": fields["service_id"]}
    counter = create(queue + "/counters", service | {"name": "Synthetic relief desk"})
    roster = c.get(queue + "/counter-staff", headers=owner)
    assert roster.status_code == 200, roster.text
    ids = {row["role"]: row["user_id"] for row in roster.json()}

    def assign(role: str, value: bool) -> None:
        result = c.put(f"{queue}/counters/{counter['id']}/assignments/{ids[role]}",
                       headers=owner, json={"assigned": value})
        assert result.status_code == 200, result.text

    assign("owner", True)
    old_reserve, new_reserve, planned = [create(schedule + "/slots", fields | {
        "starts_at": (start + timedelta(minutes=offset)).isoformat(), "allocation": allocation,
        "published": allocation == "appointment", "buffer_min": 0,
    }) for offset, allocation in ((0, "walk_in"), (45, "walk_in"), (90, "appointment"))]
    kept = create(schedule + "/bookings", {"slot_id": planned["id"]}, patient)
    lane = create(queue + "/sessions", service)
    path = f"{queue}/sessions/{lane['id']}"
    missed, waiting = [create(path + "/tokens", {}) for _ in range(2)]

    def dispatch(ticket: dict, reserve: dict) -> dict:
        return {"counter_id": counter["id"], "slot_id": reserve["id"],
                "expected_token_id": ticket["id"], "expected_version": ticket["version"]}

    original = create(path + "/call-next", dispatch(missed, old_reserve))
    reception = schedule + "/reception-bookings"
    skipped = c.patch(f"{reception}/{original['id']}", headers=owner, json={
        "action": "skip", "expected_version": original["version"], "skip_reason": "not_present",
    })
    assert skipped.status_code == 200 and skipped.json()["status"] == "skipped", skipped.text
    assign("owner", False)
    [entry] = c.get(path + "/skipped-tokens", headers=desk).json()
    joined = c.patch(f"{path}/tokens/{missed['id']}/rejoin", headers=desk,
                     json={"expected_version": entry["version"]})
    assert joined.status_code == 200 and joined.json()["token_number"] == missed["token_number"], joined.text
    queue_view = c.get(path + "/tokens", headers=owner).json()
    assert [{field: row[field] for field in waiting} for row in queue_view] == [waiting, joined.json()]

    assign("counter_staff", True)
    [station] = c.get(queue + "/my-counters", headers=relief).json()
    assert station["active"] is None
    head = create(path + "/call-next", dispatch(waiting, old_reserve), relief)
    assert head["token_number"] == waiting["token_number"]
    Clock.stamp = start
    action = f"{reception}/{head['id']}"
    active = c.patch(action, headers=relief, json={"action": "start", "expected_version": head["version"]})
    assert active.status_code == 200, active.text
    Clock.stamp += timedelta(minutes=30)
    complete = c.patch(action, headers=relief, json={"action": "complete", "expected_version": active.json()["version"]})
    assert complete.status_code == 200, complete.text
    headers = relief | {"Idempotency-Key": uuid4().hex}
    choice = dispatch(joined.json(), new_reserve)
    returned = c.post(path + "/call-next", headers=headers, json=choice)
    assert returned.status_code == 201, returned.text
    assert (returned.json()["id"], returned.json()["token_number"], returned.json()["slot"]["id"]) == (
        original["id"], missed["token_number"], new_reserve["id"],
    )
    assert c.post(path + "/call-next", headers=headers, json=choice).json() == returned.json()
    assert c.get(path + "/tokens", headers=owner).json() == []
    assert c.get(schedule + "/bookings", headers=patient).json() == [kept]
