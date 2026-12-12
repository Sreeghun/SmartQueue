from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta
from threading import Event
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, update

from app import recurring
from app.main import app
from app.models import RecurringSchedule, WorkspaceAudit
from app.recurring import refresh_due
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_rolling_rules_scope_refresh_and_catalog(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, _ = setup(c)
    outsider = login(c)
    zone = ZoneInfo("Asia/Kolkata")
    tomorrow = datetime.now(zone).date() + timedelta(days=1)
    payload = ids | {"first_date": tomorrow.isoformat(), "opens": "09:00", "closes": "11:00",
                     "weekdays": list(range(7)), "buffer_min": 0, "walk_in_every": 2,
                     "horizon_days": 7, "closed_dates": [(tomorrow + timedelta(days=1)).isoformat()]}
    path = "/api/v1/schedule/recurring"
    tenant = owner["X-Tenant-ID"]
    assert c.post(path, json=payload).status_code == 401
    assert c.post(path, headers=other, json=payload).status_code == 404
    assert c.post(path, headers=outsider | {"X-Tenant-ID": tenant}, json=payload).status_code == 404
    assert c.post(path, headers=owner, json=payload | {"price": 1}).status_code == 422
    # A pre-existing manual reservation is protected even when the new rule overlaps it.
    manual = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": datetime.combine(tomorrow, time(9), zone).isoformat(),
        "buffer_min": 0, "published": False, "allocation": "recovery",
    })
    assert manual.status_code == 201, manual.text
    result = c.post(path, headers=owner, json=payload)
    assert result.status_code == 201, result.text
    rule = result.json()
    assert rule["created"] == 19 and rule["conflicts"] == 1 and rule["active"]
    assert c.post(path, headers=owner, json=payload).status_code == 409
    assert c.get(path, headers=other).json() == []
    assert c.get(path, headers=owner).json()[0]["id"] == rule["id"]
    catalog = "/api/v1/schedule/catalog"
    params = {"tenant_id": tenant, "day": tomorrow.isoformat()}
    slots = c.get(catalog, params=params).json()
    assert len(slots) == 1 and all(s["allocation"] == "appointment" for s in slots)
    assert c.get(catalog, params={"day": tomorrow.isoformat()}).status_code == 422
    assert c.get(catalog, params=params | {"day": (tomorrow + timedelta(days=1)).isoformat()}).json() == []
    assert len(c.get(catalog, params={"tenant_id": tenant, "one_per_business": True}).json()) == 1
    before = {s["id"] for s in slots}
    # Put this fixture first in the bounded sweep even on a reused test database.
    # Only its refresh time changes; other tenants' test data is left intact.
    with app.state.engine.begin() as conn:
        oldest = conn.scalar(select(func.min(RecurringSchedule.next_refresh_at)).where(RecurringSchedule.active))
        due_before = min(oldest or datetime.now(UTC), datetime.now(UTC)) - timedelta(seconds=1)
        conn.execute(update(RecurringSchedule).where(RecurringSchedule.id == UUID(rule["id"])).values(
            next_refresh_at=due_before))
    refresh_due(app.state.engine)
    refreshed = c.get(path, headers=owner).json()[0]
    assert refreshed["created"] == 0 and refreshed["existing"] == 19 and refreshed["conflicts"] == 1
    assert {s["id"] for s in c.get(catalog, params=params).json()} == before
    assert any(s["id"] == manual.json()["id"] and s["allocation"] == "recovery" for s in c.get("/api/v1/schedule/slots", headers=owner).json())
    stop = f'{path}/{rule["id"]}/stop'
    assert c.post(stop, headers=other).status_code == 404
    assert c.post(stop, headers=owner).json()["active"] is False
    assert {s["id"] for s in c.get(catalog, params=params).json()} == before


def test_rolling_resume_obeys_local_midnight_closure_and_preserves_booking(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    zone = ZoneInfo("Asia/Kolkata")
    day = datetime.now(zone).date() + timedelta(days=2)
    next_day = day + timedelta(days=1)
    path = "/api/v1/schedule"
    closures = path + "/appointment-closures"

    def catalog(local_day):
        return c.get(path + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": local_day.isoformat()}).json()

    assert c.put(closures, headers=owner, json={"day": next_day.isoformat()}).status_code == 200
    created = c.post(path + "/recurring", headers=owner, json=ids | {
        "first_date": day.isoformat(), "opens": "00:15", "closes": "01:15",
        "weekdays": list(range(7)), "buffer_min": 0, "horizon_days": 7,
    })
    assert created.status_code == 201, created.text
    rule = created.json()
    available = catalog(day)
    assert len(available) == 2
    assert not catalog(next_day)
    expected = datetime.combine(day, time(0, 15), zone).astimezone(UTC)
    assert expected.date() < day
    first = next(row for row in available if datetime.fromisoformat(row["starts_at"]) == expected)
    booked = c.post(path + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": first["id"]})
    assert booked.status_code == 201, booked.text
    state = f"{path}/recurring/{rule['id']}"
    assert c.post(state + "/stop", headers=owner).json()["active"] is False
    assert c.put(closures, headers=owner, json={"day": day.isoformat()}).status_code == 200
    resumed = c.post(state + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["active"] is True, resumed.text
    assert resumed.json()["created"] == 0
    assert resumed.json()["skipped_days"] == 2
    assert not catalog(day) and not catalog(next_day)
    retained, = c.get(path + "/bookings", headers=customer).json()
    assert (retained["id"], retained["status"], retained["slot"]["id"]) == (
        booked.json()["id"], "confirmed", first["id"],
    )


def test_paused_revision_resumes_around_new_resource_occupation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    original_customer, other_customer = login(c), login(c)
    zone = ZoneInfo("Asia/Kolkata")
    day = datetime.now(zone).date() + timedelta(days=2)
    closure = day + timedelta(days=1)
    eligible = closure + timedelta(days=1)
    path = "/api/v1/schedule"
    branch = c.post("/api/v1/branches", headers=owner, json={"name": "East", "timezone": "Asia/Kolkata"})
    assert branch.status_code == 201, branch.text
    resource = c.post("/api/v1/resources", headers=owner, json={
        "branch_id": branch.json()["id"], "name": "Shared room", "kind": "Room",
    })
    assert resource.status_code == 201, resource.text
    assignment = {"branch_id": branch.json()["id"], "resource_id": resource.json()["id"]}
    policy = {"first_date": day.isoformat(), "opens": "09:00", "closes": "09:30",
              "weekdays": list(range(7)), "buffer_min": 0, "horizon_days": 7}

    def catalog(local_day):
        reply = c.get(path + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": local_day.isoformat()})
        assert reply.status_code == 200, reply.text
        return reply.json()

    def book(customer, slot_id):
        booked = c.post(path + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                        json={"slot_id": slot_id})
        assert booked.status_code == 201, booked.text
        history = c.get(path + "/bookings", headers=customer)
        assert history.status_code == 200, history.text
        return history.json()

    created = c.post(path + "/recurring", headers=owner, json=ids | assignment | policy)
    assert created.status_code == 201, created.text
    rule = f'{path}/recurring/{created.json()["id"]}'
    initial, = catalog(day)
    original = book(original_customer, initial["id"])
    assert c.post(rule + "/stop", headers=owner).json()["active"] is False

    substitute = c.post(path + "/professionals", headers=owner, json={"name": "Second professional", "specialty": "Synthetic service"})
    assert substitute.status_code == 201, substitute.text
    taken = c.post(path + "/slots", headers=owner, json=ids | assignment | {
        "professional_id": substitute.json()["id"], "starts_at": datetime.combine(day, time(10), zone).isoformat(),
        "buffer_min": 0, "published": True,
    })
    assert taken.status_code == 201, taken.text
    competing = book(other_customer, taken.json()["id"])
    assert c.put(path + "/appointment-closures", headers=owner, json={"day": closure.isoformat()}).status_code == 200

    previous_eligible, = catalog(eligible)
    revised = c.patch(rule, headers=owner, json=policy | {"opens": "10:00", "closes": "10:30"})
    assert revised.status_code == 200 and revised.json()["active"] is False, revised.text
    assert catalog(eligible) == [previous_eligible]

    resumed = c.post(rule + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["active"] is True, resumed.text
    assert resumed.json()["conflicts"] == 1 and resumed.json()["skipped_days"] == 1
    assert not catalog(day)
    assert not catalog(closure)
    open_slots = catalog(eligible)
    assert len(open_slots) == 2
    assert {datetime.fromisoformat(row["starts_at"]).astimezone(zone).time() for row in open_slots} == {
        time(9), time(10),
    }
    assert previous_eligible in open_slots
    repeated = c.post(rule + "/resume", headers=owner)
    assert repeated.status_code == 200, repeated.text
    renewed, previous = repeated.json(), resumed.json()
    assert datetime.fromisoformat(renewed.pop("next_refresh_at")) == datetime.fromisoformat(previous.pop("next_refresh_at"))
    assert renewed == previous
    assert catalog(eligible) == open_slots
    assert c.get(path + "/bookings", headers=original_customer).json() == original
    assert c.get(path + "/bookings", headers=other_customer).json() == competing


def test_stop_serializes_with_rolling_refresh_and_preserves_confirmed_visit(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    zone = ZoneInfo("Asia/Kolkata")
    now = datetime.now(UTC)
    today = now.astimezone(zone).date()
    day = today + timedelta(days=1)
    base = "/api/v1/schedule"
    created = c.post(base + "/recurring", headers=owner, json=ids | {
        "first_date": day.isoformat(), "opens": "09:00", "closes": "09:30",
        "weekdays": list(range(7)), "buffer_min": 0, "horizon_days": 7,
    })
    assert created.status_code == 201, created.text
    rule_id = UUID(created.json()["id"])

    def public(day_to_read):
        response = c.get(base + "/catalog", params={"tenant_id": owner["X-Tenant-ID"],
                                                    "day": day_to_read.isoformat()})
        assert response.status_code == 200, response.text
        return response.json()

    [first] = public(day)
    created_visit = c.post(base + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                           json={"slot_id": first["id"]})
    assert created_visit.status_code == 201, created_visit.text
    receipt = c.get(base + "/bookings", headers=customer).json()
    seventh, eighth = today + timedelta(days=7), today + timedelta(days=8)
    assert public(seventh) == public(eighth) == []

    engine = app.state.engine
    with engine.begin() as conn:
        oldest = conn.scalar(select(func.min(RecurringSchedule.next_refresh_at)).where(RecurringSchedule.active))
        conn.execute(update(RecurringSchedule).where(RecurringSchedule.id == rule_id).values(
            next_refresh_at=min(oldest or now, now) - timedelta(seconds=1)))

    sweep_clock = now + timedelta(days=1)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return sweep_clock.astimezone(tz)

    monkeypatch.setattr(recurring, "datetime", Clock)
    refresh_entered, allow_refresh, stop_lock_requested = Event(), Event(), Event()
    materialize = recurring.materialize

    def pause_our_refresh(db, rule, tenant, service, current):
        if rule.id == rule_id:
            refresh_entered.set()
            assert allow_refresh.wait(8), "Timed out waiting for staff Stop"
        return materialize(db, rule, tenant, service, current)

    def observe_lock(_conn, _cursor, statement, _parameters, _context, _executemany):
        # The sweep already holds this lock. Observe Stop reaching its tenant
        # lock, not simply its request thread starting.
        if refresh_entered.is_set() and "FROM tenants" in statement and "FOR UPDATE OF tenants" in statement:
            stop_lock_requested.set()

    monkeypatch.setattr(recurring, "materialize", pause_our_refresh)
    stop = f"{base}/recurring/{rule_id}/stop"
    event.listen(engine, "before_cursor_execute", observe_lock)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            refreshed = pool.submit(refresh_due, engine)
            try:
                assert refresh_entered.wait(4), "Rolling refresh never reached materialization"
                stopping = pool.submit(c.post, stop, headers=owner)
                assert stop_lock_requested.wait(4), "Staff Stop never requested its tenant lock"
                assert not stopping.done()
            finally:
                allow_refresh.set()
            refreshed.result(timeout=10)
            stopped = stopping.result(timeout=10)
    finally:
        event.remove(engine, "before_cursor_execute", observe_lock)

    assert stopped.status_code == 200 and stopped.json()["active"] is False, stopped.text
    assert stopped.json()["created"] == 1
    [last_published] = public(seventh)
    assert c.post(stop, headers=owner).json()["active"] is False

    sweep_clock = now + timedelta(days=2)
    refresh_due(engine)
    assert public(seventh) == [last_published]
    assert public(eighth) == []
    assert c.get(base + "/bookings", headers=customer).json() == receipt
    with engine.connect() as conn:
        count = conn.scalar(select(func.count()).select_from(WorkspaceAudit).where(
            WorkspaceAudit.subject_id == rule_id, WorkspaceAudit.action == "recurring_stopped",
        ))
    assert count == 1


def test_holiday_in_hybrid_rolling_rule_preserves_exact_reserve_when_reopened(
    schedule_client: TestClient,
) -> None:
    from test_locations import _branch, _resource

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone=zone.key)
    customer = login(c)
    branch = _branch(c, owner, "Synthetic hybrid branch")
    equipment = _resource(c, owner, branch["id"], "Shared hybrid treatment room")
    local_day = datetime.now(zone).date() + timedelta(days=3)
    holiday = local_day + timedelta(days=1)
    schedule = "/api/v1/schedule"
    closures = schedule + "/appointment-closures"
    closed = c.put(closures, headers=owner, json={"day": holiday.isoformat()})
    assert closed.status_code == 200, closed.text
    reserved = c.post(schedule + "/recurring", headers=owner, json=ids | {
        "branch_id": branch["id"], "resource_id": equipment["id"],
        "first_date": local_day.isoformat(), "opens": "07:00", "closes": "08:30",
        "weekdays": [local_day.weekday(), holiday.weekday()], "buffer_min": 0,
        "walk_in_every": 2, "horizon_days": 7,
    })
    assert reserved.status_code == 201, reserved.text
    rule = reserved.json()
    assert (rule["created"], rule["existing"], rule["conflicts"], rule["skipped_days"]) == (4, 0, 0, 1)

    def slots(day, path: str) -> list[dict]:
        response = c.get(schedule + path, headers=owner if path == "/slots" else {},
                         params={"day": day.isoformat(), "tenant_id": owner["X-Tenant-ID"]})
        assert response.status_code == 200, response.text
        return response.json()

    regular = slots(local_day, "/catalog")
    assert len(regular) == 2
    bookings = schedule + "/bookings"
    confirmed = c.post(bookings, headers=customer | {"Idempotency-Key": uuid4().hex},
                       json={"slot_id": regular[0]["id"]})
    assert confirmed.status_code == 201, confirmed.text
    [holiday_reserve] = slots(holiday, "/slots")
    assert holiday_reserve["allocation"] == "walk_in" and holiday_reserve["published"] is False
    assert datetime.fromisoformat(holiday_reserve["starts_at"]) == datetime.combine(holiday, time(7, 30), zone)
    assert slots(holiday, "/catalog") == []

    state = f"{schedule}/recurring/{rule['id']}"
    stopped = c.post(state + "/stop", headers=owner)
    assert stopped.status_code == 200 and stopped.json()["active"] is False, stopped.text
    reopened = c.delete(f"{closures}/{holiday}", headers=owner)
    assert reopened.status_code == 200 and reopened.json()["closed"] is False, reopened.text
    assert slots(holiday, "/catalog") == [] and slots(holiday, "/slots") == [holiday_reserve]
    resumed = c.post(state + "/resume", headers=owner)
    assert resumed.status_code == 200, resumed.text
    result = resumed.json()
    assert (result["created"], result["existing"], result["conflicts"], result["skipped_days"]) == (2, 4, 0, 0)
    restored = slots(holiday, "/slots")
    assert [row for row in restored if row["allocation"] == "walk_in"] == [holiday_reserve]
    assert [datetime.fromisoformat(row["starts_at"]) for row in slots(holiday, "/catalog")] == [
        datetime.combine(holiday, time(7), zone), datetime.combine(holiday, time(8), zone),
    ]
    assert c.get(bookings, headers=customer).json() == [confirmed.json()]


def test_rolling_room_skips_repeated_dst_hour_without_moving_neighboring_bookings(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import schedule_api
    from test_locations import _resource

    c = schedule_client
    zone = ZoneInfo("America/New_York")
    owner, ids = setup(c, timezone=zone.key)
    before_customer, after_customer = login(c), login(c)
    created_branch = c.post("/api/v1/branches", headers=owner,
                            json={"name": "Synthetic overnight branch", "timezone": zone.key})
    assert created_branch.status_code == 201, created_branch.text
    branch = created_branch.json()
    equipment = _resource(c, owner, branch["id"], "Overnight treatment room")
    before = datetime(2033, 11, 5, tzinfo=zone).date()
    repeated, after = before + timedelta(days=1), before + timedelta(days=2)
    assert datetime.combine(repeated, time(1), zone).utcoffset() != datetime.combine(
        repeated, time(1), zone).replace(fold=1).utcoffset()

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2033, 11, 4, 12, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    base = "/api/v1/schedule"
    response = c.post(base + "/recurring", headers=owner, json=ids | {
        "branch_id": branch["id"], "resource_id": equipment["id"], "first_date": before.isoformat(),
        "opens": "01:00", "closes": "02:00", "weekdays": [before.weekday(), repeated.weekday(), after.weekday()],
        "buffer_min": 0, "horizon_days": 7,
    })
    assert response.status_code == 201, response.text
    rule = response.json()
    assert (rule["created"], rule["conflicts"], rule["skipped_days"]) == (4, 0, 1)

    def catalog(day) -> list[dict]:
        result = c.get(base + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day.isoformat()})
        assert result.status_code == 200, result.text
        return result.json()

    assert catalog(repeated) == []
    left, right = catalog(before), catalog(after)
    assert [datetime.fromisoformat(row["starts_at"]) for row in left] == [
        datetime(2033, 11, 5, 5, minute, tzinfo=UTC) for minute in (0, 30)
    ]
    assert [datetime.fromisoformat(row["starts_at"]) for row in right] == [
        datetime(2033, 11, 7, 6, minute, tzinfo=UTC) for minute in (0, 30)
    ]
    bookings = base + "/bookings"
    preserved = []
    for customer, pair in ((before_customer, left), (after_customer, right)):
        booked = c.post(bookings, headers=customer | {"Idempotency-Key": uuid4().hex}, json={"slot_id": pair[0]["id"]})
        assert booked.status_code == 201, booked.text
        preserved.append((customer, booked.json()))

    path = f"{base}/recurring/{rule['id']}"
    assert c.post(path + "/stop", headers=owner).status_code == 200
    reread = c.post(path + "/resume", headers=owner)
    assert reread.status_code == 200, reread.text
    updated = reread.json()
    assert (updated["created"], updated["existing"], updated["conflicts"], updated["skipped_days"]) == (0, 4, 0, 1)
    assert catalog(repeated) == []
    assert [row["id"] for row in catalog(before)] == [left[1]["id"]]
    assert [row["id"] for row in catalog(after)] == [right[1]["id"]]
    for customer, existing in preserved:
        assert c.get(bookings, headers=customer).json() == [existing]
