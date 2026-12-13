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


def test_staff_absence_hides_only_affected_rolling_slots_and_keeps_existing_visit(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, primary = setup(c, timezone="UTC")
    original_customer, alternate_customer = login(c), login(c)
    root = "/api/v1/schedule"
    day = datetime.now(UTC).date() + timedelta(days=2)
    start = datetime.combine(day, time(9), UTC)
    other = c.post(root + "/professionals", headers=owner, json={
        "name": "Relief professional", "specialty": "Synthetic service",
    })
    assert other.status_code == 201, other.text
    relief = primary | {"professional_id": other.json()["id"]}
    for fields in (primary, relief):
        rule = c.post(root + "/recurring", headers=owner, json=fields | {
            "first_date": day.isoformat(), "opens": "09:00", "closes": "10:00",
            "weekdays": [day.weekday()], "horizon_days": 7, "buffer_min": 0,
        })
        assert rule.status_code == 201 and rule.json()["created"] == 2, rule.text

    def catalog() -> dict[tuple[str, datetime], str]:
        response = c.get(root + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day.isoformat()})
        assert response.status_code == 200, response.text
        return {(row["professional_id"], datetime.fromisoformat(row["starts_at"])): row["id"]
                for row in response.json()}

    def book(customer: dict, slot_id: str):
        return c.post(root + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                      json={"slot_id": slot_id})

    expected = catalog()
    assert len(expected) == 4
    original = expected[primary["professional_id"], start]
    withheld = expected[primary["professional_id"], start + timedelta(minutes=30)]
    alternative = expected[relief["professional_id"], start]
    first = book(original_customer, original)
    assert first.status_code == 201, first.text

    fault = f"{root}/disruptions/{uuid4()}"
    reported = c.put(fault, headers=owner, json={
        "cause": "staff_absence", "professional_id": primary["professional_id"],
        "start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat(),
        "blocks_appointments": True,
    })
    assert reported.status_code == 200, reported.text
    assert catalog() == {key: val for key, val in expected.items() if key[0] == relief["professional_id"]}
    rejected = book(alternate_customer, withheld)
    assert (rejected.status_code, rejected.json()["code"]) == (409, "SLOT_UNAVAILABLE"), rejected.text
    alternate = book(alternate_customer, alternative)
    assert alternate.status_code == 201, alternate.text

    restored = c.put(fault + "/resolve", headers=owner)
    assert restored.status_code == 200, restored.text
    assert catalog() == {key: val for key, val in expected.items() if val not in (original, alternative)}
    for customer, reservation in ((original_customer, first), (alternate_customer, alternate)):
        history = c.get(root + "/bookings", headers=customer)
        assert history.status_code == 200 and history.json() == [reservation.json()], history.text


def test_rolling_revision_keeps_midnight_booking_and_offer_while_adding_capacity(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, fields = setup(c, timezone=zone.key)
    original_customer, waiting_customer, fresh_customer = (login(c) for _ in range(3))
    start = datetime.combine(datetime.now(zone).date() + timedelta(days=2), time.min, zone)
    day = start.date()
    assert start.astimezone(UTC).date() < day
    root = "/api/v1/schedule"
    bookings = root + "/bookings"
    policy = {"first_date": day.isoformat(), "opens": "00:00", "closes": "01:00",
              "weekdays": [day.weekday()], "horizon_days": 7, "buffer_min": 0}

    def catalog() -> dict[datetime, str]:
        response = c.get(root + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day.isoformat()})
        assert response.status_code == 200, response.text
        return {datetime.fromisoformat(row["starts_at"]).astimezone(zone): row["id"] for row in response.json()}

    def book(actor: dict, slot_id: str) -> dict:
        response = c.post(bookings, headers=actor | {"Idempotency-Key": uuid4().hex}, json={"slot_id": slot_id})
        assert response.status_code == 201, response.text
        return response.json()

    created = c.post(root + "/recurring", headers=owner, json=fields | policy)
    assert created.status_code == 201, created.text
    before = catalog()
    assert set(before) == {start, start + timedelta(minutes=30)}
    preserved = book(original_customer, before[start])
    _join(c, waiting_customer, fields, start)
    issued = _issue(c, owner, before[start + timedelta(minutes=30)])
    assert issued.status_code == 201, issued.text
    offer = issued.json()

    rule = f"{root}/recurring/{created.json()['id']}"
    stopped = c.post(rule + "/stop", headers=owner)
    assert stopped.status_code == 200 and not stopped.json()["active"], stopped.text
    revised = c.patch(rule, headers=owner, json=policy | {"closes": "01:30"})
    assert revised.status_code == 200 and not revised.json()["active"], revised.text
    assert not catalog()

    resumed = c.post(rule + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["created"] == 1, resumed.text
    after = catalog()
    assert set(after) == {start + timedelta(hours=1)}
    assert c.post(rule + "/resume", headers=owner).status_code == 200
    assert catalog() == after
    assert c.get(OFFERS, headers=waiting_customer).json() == {"items": [offer]}
    assert c.get(bookings, headers=waiting_customer).json() == []

    fresh = book(fresh_customer, next(iter(after.values())))
    accepted = c.post(f"{OFFERS}/{offer['id']}/accept",
                      headers=waiting_customer | {"Idempotency-Key": uuid4().hex},
                      json={"expected_version": offer["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == before[start + timedelta(minutes=30)], accepted.text
    assert not catalog()
    for actor, receipt in ((original_customer, preserved), (fresh_customer, fresh), (waiting_customer, accepted.json())):
        assert c.get(bookings, headers=actor).json() == [receipt]


def test_rule_only_holiday_reopens_on_explicit_resume_without_touching_adjacent_provider(
    schedule_client: TestClient,
) -> None:
    from test_slot_assignments import professional

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, fields = setup(c, timezone=zone.key)
    neighbor_fields = fields | professional(c, owner, "Independent holiday provider")
    day = datetime.now(zone).date() + timedelta(days=2)
    holiday = day + timedelta(days=1)
    root = "/api/v1/schedule"
    bookings = root + "/bookings"
    policy = {"first_date": day.isoformat(), "opens": "00:00", "closes": "01:30",
              "weekdays": [day.weekday(), holiday.weekday()], "horizon_days": 7,
              "buffer_min": 0, "walk_in_every": 2}

    def create(fields: dict, closed_dates: list[str]) -> dict:
        response = c.post(root + "/recurring", headers=owner, json=fields | policy | {"closed_dates": closed_dates})
        assert response.status_code == 201, response.text
        return response.json()

    def capacity(provider: dict, date, path: str = "/slots") -> list[dict]:
        response = c.get(root + path, headers=owner if path == "/slots" else {},
                         params={"tenant_id": owner["X-Tenant-ID"], "day": date.isoformat()})
        assert response.status_code == 200, response.text
        return [row for row in response.json() if row["professional_id"] == provider["professional_id"]]

    rule = create(fields, [holiday.isoformat()])
    create(neighbor_fields, [])
    assert rule["created"] == 3 and rule["closed_dates"] == [holiday.isoformat()]
    assert capacity(fields, holiday) == []
    appointments = capacity(neighbor_fields, holiday, "/catalog")
    assert len(appointments) == 2
    first = next(row for row in appointments if datetime.fromisoformat(row["starts_at"]).astimezone(zone).time() == time.min)
    assert datetime.fromisoformat(first["starts_at"]).astimezone(UTC).date() < holiday
    customer = login(c)
    booked = c.post(bookings, headers=customer | {"Idempotency-Key": uuid4().hex}, json={"slot_id": first["id"]})
    assert booked.status_code == 201, booked.text
    independent = capacity(neighbor_fields, holiday)
    existing = capacity(fields, day)

    path = f"{root}/recurring/{rule['id']}"
    stopped = c.post(path + "/stop", headers=owner)
    assert stopped.status_code == 200 and not stopped.json()["active"], stopped.text
    revised = c.patch(path, headers=owner, json=policy | {"closed_dates": []})
    assert revised.status_code == 200 and not revised.json()["active"], revised.text
    assert capacity(fields, holiday) == []
    resumed = c.post(path + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["created"] == 3, resumed.text
    materialized = capacity(fields, holiday)
    assert len(materialized) == 3
    [reserve] = [row for row in materialized if row["allocation"] == "walk_in"]
    assert not reserve["published"]
    public = capacity(fields, holiday, "/catalog")
    assert len(public) == 2 and reserve["id"] not in {row["id"] for row in public}
    assert c.post(path + "/resume", headers=owner).status_code == 200
    assert capacity(fields, holiday) == materialized
    assert capacity(fields, day) == existing
    assert capacity(neighbor_fields, holiday) == independent
    assert c.get(bookings, headers=customer).json() == [booked.json()]


def test_rolling_hours_extension_keeps_dispatched_walk_in_and_separate_public_capacity(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import live_queue_api, schedule_api

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, new_customer = login(c), login(c)
    day = datetime.now(UTC).date() + timedelta(days=2)
    queue, schedule = "/api/v1/queue", "/api/v1/schedule"

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.combine(day, time(8), UTC).astimezone(tz)

    for module in (live_queue_api, schedule_api, recurring):
        monkeypatch.setattr(module, "datetime", Clock)

    def post(path: str, body: dict, headers: dict = owner) -> dict:
        result = c.post(path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=body)
        assert result.status_code == 201, result.text
        return result.json()

    def slots() -> dict[time, dict]:
        response = c.get(schedule + "/slots", headers=owner, params={"day": day})
        assert response.status_code == 200, response.text
        return {datetime.fromisoformat(row["starts_at"]).time(): row for row in response.json()}

    policy = {"first_date": day.isoformat(), "opens": "09:00", "closes": "10:00",
              "weekdays": [day.weekday()], "horizon_days": 7, "buffer_min": 0, "walk_in_every": 2}
    rule = post(schedule + "/recurring", fields | policy)
    original = slots()
    assert set(original) == {time(9), time(9, 30)}
    assert original[time(9)]["published"] and not original[time(9, 30)]["published"]
    bookings = schedule + "/bookings"
    reserved = post(bookings, {"slot_id": original[time(9)]["id"]}, customer)
    counter = post(queue + "/counters", {"name": "Rolling appointment desk", "service_id": fields["service_id"]})
    roster = c.get(queue + "/counter-staff", headers=owner)
    assert roster.status_code == 200, roster.text
    owner_id = next(row["user_id"] for row in roster.json() if row["role"] == "owner")
    assigned = c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}", headers=owner, json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    lane = post(queue + "/sessions", {"service_id": fields["service_id"]})
    lane_path = f"{queue}/sessions/{lane['id']}"
    ticket, waiting = [post(lane_path + "/tokens", {}) for _ in range(2)]
    called = post(lane_path + "/call-next", {
        "slot_id": original[time(9, 30)]["id"], "counter_id": counter["id"],
        "expected_token_id": ticket["id"], "expected_version": ticket["version"],
    })
    path = f"{schedule}/recurring/{rule['id']}"
    before = slots()
    assert c.post(path + "/stop", headers=owner).status_code == 200
    revised = c.patch(path, headers=owner, json=policy | {"closes": "11:00"})
    assert revised.status_code == 200 and not revised.json()["active"], revised.text
    assert slots() == before

    resumed = c.post(path + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["created"] == 2, resumed.text
    after = slots()
    assert set(after) == {time(9), time(9, 30), time(10), time(10, 30)}
    assert all(after[at] == before[at] for at in before)
    catalog = c.get(schedule + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day})
    assert catalog.status_code == 200, catalog.text
    assert [item["id"] for item in catalog.json()] == [after[time(10)]["id"]]
    assert after[time(10, 30)]["allocation"] == "walk_in" and not after[time(10, 30)]["published"]
    post(bookings, {"slot_id": after[time(10)]["id"]}, new_customer)
    [station] = c.get(queue + "/my-counters", headers=owner).json()
    assert station["active"]["id"] == called["id"] and station["active"]["version"] == called["version"]
    [still_waiting] = c.get(lane_path + "/tokens", headers=owner).json()
    assert {name: still_waiting[name] for name in waiting} == waiting
    assert c.get(bookings, headers=customer).json() == [reserved]


def test_paused_rolling_branch_revision_preserves_confirmed_original_and_other_provider(
    schedule_client: TestClient,
) -> None:
    from test_locations import _branch, _resource
    from test_slot_assignments import professional

    c = schedule_client
    owner, primary = setup(c, timezone="UTC")
    other_provider = primary | professional(c, owner, "Independent synthetic clinician")
    original_customer, neighbor, new_customer = (login(c) for _ in range(3))
    east, west = [_branch(c, owner, label) for label in ("Original practice", "New practice")]
    original_room = _resource(c, owner, east["id"], "Original room")
    day = datetime.now(UTC).date() + timedelta(days=2)
    root = "/api/v1/schedule"
    bookings = root + "/bookings"
    policy = {"first_date": day.isoformat(), "opens": "09:00", "closes": "09:30",
              "weekdays": [day.weekday()], "horizon_days": 7, "buffer_min": 0}

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    def calendar() -> dict[tuple[str, time], dict]:
        response = c.get(root + "/slots", headers=owner, params={"day": day})
        assert response.status_code == 200, response.text
        return {(row["professional_id"], datetime.fromisoformat(row["starts_at"]).time()): row
                for row in response.json()}

    recurring_path = root + "/recurring"
    original_rule = create(recurring_path, primary | policy | {
        "branch_id": east["id"], "resource_id": original_room["id"],
    })
    neighbor_rule = create(recurring_path, other_provider | policy | {"branch_id": west["id"]})
    first = calendar()
    original_slot = first[primary["professional_id"], time(9)]
    neighbor_slot = first[other_provider["professional_id"], time(9)]
    reserved = create(bookings, {"slot_id": original_slot["id"]}, original_customer)
    kept = create(bookings, {"slot_id": neighbor_slot["id"]}, neighbor)
    before = calendar()
    path = f"{recurring_path}/{original_rule['id']}"

    stopped = c.post(path + "/stop", headers=owner)
    assert stopped.status_code == 200 and not stopped.json()["active"], stopped.text
    revised = c.patch(path, headers=owner, json=policy | {
        "branch_id": west["id"], "opens": "10:00", "closes": "10:30",
    })
    assert revised.status_code == 200 and not revised.json()["active"], revised.text
    assert (revised.json()["branch_id"], revised.json()["resource_id"]) == (west["id"], None)
    assert calendar() == before

    resumed = c.post(path + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["created"] == 1, resumed.text
    after = calendar()
    assert all(after[stamp] == previous for stamp, previous in before.items())
    [added] = set(after) - set(before)
    assert added == (primary["professional_id"], time(10))
    assert after[added]["branch_name"] == west["name"]
    second_resume = c.post(path + "/resume", headers=owner)
    assert second_resume.status_code == 200, second_resume.text
    assert calendar() == after
    listed = c.get(recurring_path, headers=owner)
    assert listed.status_code == 200, listed.text
    untouched = next(rule for rule in listed.json() if rule["id"] == neighbor_rule["id"])
    assert datetime.fromisoformat(untouched.pop("next_refresh_at")) == datetime.fromisoformat(
        neighbor_rule.pop("next_refresh_at")
    )
    assert untouched == neighbor_rule

    new = create(bookings, {"slot_id": after[added]["id"]}, new_customer)
    assert new["slot"]["branch_name"] == west["name"]
    assert c.get(bookings, headers=original_customer).json() == [reserved]
    assert c.get(bookings, headers=neighbor).json() == [kept]
