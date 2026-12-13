"""Synthetic PostgreSQL coverage of manual, batch and rolling slot assignment."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import RecurringSchedule, ScheduleSlot
from app.recurring import refresh_due

from test_locations import _branch, _resource
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
SCHEDULE = "/api/v1/schedule"
SLOTS = SCHEDULE + "/slots"


def professional(c: TestClient, headers: dict[str, str], name: str) -> dict[str, str]:
    result = c.post(SCHEDULE + "/professionals", headers=headers, json={"name": name, "specialty": "Synthetic"})
    assert result.status_code == 201, result.text
    return {"professional_id": result.json()["id"]}


def assign(branch: dict, resource: dict) -> dict:
    return {"branch_id": branch["id"], "resource_id": resource["id"]}


def test_manual_assignment_scope_and_customer_projection(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    foreign, _ = setup(c)
    manager = _member(c, owner, "manager")
    receptionist = _member(c, owner, "receptionist")
    branch = _branch(c, owner, "Synthetic East")
    other_branch = _branch(c, owner, "Synthetic West")
    foreign_branch = _branch(c, foreign, "Synthetic Foreign")
    resource = _resource(c, owner, branch["id"], "Private device")
    foreign_resource = _resource(c, foreign, foreign_branch["id"], "Foreign device")
    archived_branch = _branch(c, owner, "Inactive branch")
    assert c.patch("/api/v1/branches/" + archived_branch["id"], headers=owner,
                   json={"expected_version": 1, "active": False}).status_code == 200
    body = ids | {"starts_at": (datetime.now(UTC) + timedelta(days=2)).isoformat(), "published": True}
    for assignment in (assign(foreign_branch, foreign_resource), assign(branch, foreign_resource),
                       assign(other_branch, resource), {"branch_id": archived_branch["id"]}):
        assert c.post(SLOTS, headers=owner, json=body | assignment).status_code == 404
    assert c.post(SLOTS, headers=owner, json=body | {"resource_id": resource["id"]}).status_code == 422
    assert c.post(SLOTS, headers=receptionist, json=body | assign(branch, resource)).status_code == 403
    assert c.post(SLOTS, headers=login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]},
                  json=body | assign(branch, resource)).status_code == 404
    created = c.post(SLOTS, headers=manager, json=body | assign(branch, resource))
    assert created.status_code == 201, created.text
    slot_id = created.json()["id"]
    catalog = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"]}).json()
    public = next(slot for slot in catalog if slot["id"] == slot_id)
    assert public["branch_name"] == branch["name"]
    assert {"resource_id", "resource_name", "branch_id"}.isdisjoint(public)
    assert resource["name"] not in str(public)
    assert c.patch("/api/v1/resources/" + resource["id"], headers=owner,
                   json={"expected_version": 1, "active": False}).status_code == 200
    assert c.post(SLOTS, headers=owner, json=body | assign(branch, resource)).status_code == 404
    legacy = c.post(SLOTS, headers=receptionist, json=body | professional(c, owner, "Legacy professional"))
    assert legacy.status_code == 201, legacy.text
    customer = login(c)
    booked = c.post(SCHEDULE + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": legacy.json()["id"]})
    assert booked.status_code == 201, booked.text
    assert booked.json()["slot"]["branch_name"] is None

    with Session(c.app.state.engine) as db, pytest.raises(IntegrityError):
        db.execute(update(ScheduleSlot).where(ScheduleSlot.id == UUID(slot_id))
                   .values(branch_id=UUID(other_branch["id"])))


def test_concurrent_writers_respect_resource_buffer_and_professional_scope(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    branch = _branch(c, owner, "Synthetic East")
    other_branch = _branch(c, owner, "Synthetic West")
    resource = _resource(c, owner, branch["id"], "Shared device")
    other = ids | professional(c, owner, "Second professional")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    day = start.date().isoformat()
    manual = ids | assign(branch, resource) | {"starts_at": start.isoformat()}
    batch = other | assign(branch, resource) | {
        "first_date": day, "last_date": day, "opens": "09:00", "closes": "09:40",
        "weekdays": [start.weekday()],
    }
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(c.post, SLOTS, headers=owner, json=manual)
        second = pool.submit(c.post, SLOTS + "/generate", headers=owner, json=batch)
        results = [first.result(), second.result()]
    assert sorted(r.status_code for r in results) == [201, 409], [r.text for r in results]
    winner, loser = (other, ids) if results[1].status_code == 201 else (ids, other)
    reserved = c.get(SLOTS, headers=owner, params={"day": day}).json()
    assert len(reserved) == 1 and reserved[0]["professional_id"] == winner["professional_id"]
    for offset, expected in ((30, 409), (40, 201)):
        collision = loser | assign(branch, resource) | {"starts_at": (start + timedelta(minutes=offset)).isoformat()}
        assert c.post(SLOTS, headers=owner, json=collision).status_code == expected
    assert c.post(SLOTS, headers=owner, json=winner | {
        "branch_id": other_branch["id"], "starts_at": start.isoformat(),
    }).status_code == 409
    next_day = start + timedelta(days=1)
    payload = batch | {"first_date": next_day.date().isoformat(), "last_date": next_day.date().isoformat(),
                       "weekdays": [next_day.weekday()]}
    generated = c.post(SLOTS + "/generate", headers=owner, json=payload)
    assert generated.status_code == 201 and generated.json()["created"] == 1, generated.text
    replay = c.post(SLOTS + "/generate", headers=owner, json=payload)
    assert replay.status_code == 201 and replay.json()["existing"] == 1, replay.text
    assert c.post(SLOTS + "/generate", headers=owner, json=payload | {"resource_id": None}).status_code == 409


def test_rolling_assignment_generation_revision_and_archive(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    branch = _branch(c, owner, "Synthetic branch")
    resource = _resource(c, owner, branch["id"], "Shared device")
    alternative = _resource(c, owner, branch["id"], "Alternative device")
    other = ids | professional(c, owner, "Second professional")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    day = start.date().isoformat()
    blocked = c.post(SLOTS, headers=owner, json=other | assign(branch, resource) | {"starts_at": start.isoformat()})
    assert blocked.status_code == 201, blocked.text
    policy = {"first_date": day, "opens": "09:00", "closes": "10:20",
              "weekdays": [start.weekday()], "horizon_days": 7}
    rules = SCHEDULE + "/recurring"
    created = c.post(rules, headers=owner, json=ids | assign(branch, resource) | policy)
    assert created.status_code == 201, created.text
    rule = created.json()
    assert (rule["created"], rule["conflicts"]) == (1, 1)
    assert rule["resource_id"] == resource["id"]
    rule_path = rules + "/" + rule["id"]
    legacy_edit = c.patch(rule_path, headers=owner, json=policy)
    assert legacy_edit.status_code == 200 and legacy_edit.json()["existing"] == 1, legacy_edit.text
    available = c.get(SLOTS, headers=owner, params={"day": day}).json()
    generated = next(slot for slot in available if slot["professional_id"] == ids["professional_id"])
    customer = login(c)
    booked = c.post(SCHEDULE + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": generated["id"]})
    assert booked.status_code == 201, booked.text
    revised = c.patch(rule_path, headers=owner, json=policy | assign(branch, alternative))
    assert revised.status_code == 200 and revised.json()["created"] == 1, revised.text
    assert c.patch("/api/v1/resources/" + alternative["id"], headers=owner,
                   json={"expected_version": 1, "active": False}).status_code == 200
    with Session(c.app.state.engine) as db:
        due = datetime(2000, 1, 1, tzinfo=UTC)
        row = db.get(RecurringSchedule, UUID(rule["id"]))
        assert row is not None
        row.next_refresh_at = due
        db.commit()
    refresh_due(c.app.state.engine)
    with Session(c.app.state.engine) as db:
        row = db.get(RecurringSchedule, UUID(rule["id"]))
        assert row is not None and row.next_refresh_at > due
        slot = db.scalar(select(ScheduleSlot).where(ScheduleSlot.id == UUID(generated["id"])))
        assert slot is not None and slot.resource_id == UUID(resource["id"])
    assert c.get(SCHEDULE + "/bookings", headers=customer).json()[0]["id"] == booked.json()["id"]
    assert c.post(rule_path + "/stop", headers=owner).status_code == 200
    assert c.post(rule_path + "/resume", headers=owner).status_code == 404


def test_resource_reactivation_restores_pending_alternative_but_never_moves_booking(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    desk = _member(c, owner, "receptionist")
    customer = login(c)
    other = login(c)
    branch = _branch(c, owner, "Synthetic staffed branch")
    regular = _resource(c, owner, branch["id"], "Regular station")
    alternate = _resource(c, owner, branch["id"], "Temporary station")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)

    def create(fields: dict, at: datetime) -> str:
        result = c.post(SLOTS, headers=owner, json=fields | {
            "starts_at": at.isoformat(), "published": True, "buffer_min": 0,
        })
        assert result.status_code == 201, result.text
        return result.json()["id"]

    original = create(ids | assign(branch, regular), start)
    replacement = create(ids | assign(branch, alternate), start + timedelta(hours=1))
    unrelated = create(ids | professional(c, owner, "Separate operator") | assign(branch, regular),
                       start + timedelta(hours=1))
    bookings = SCHEDULE + "/bookings"
    issued = c.post(bookings, headers=customer | {"Idempotency-Key": uuid4().hex}, json={"slot_id": original})
    assert issued.status_code == 201, issued.text
    original_receipt = issued.json()
    proposal = c.post(f"{SCHEDULE}/reception-bookings/{original_receipt['id']}/proposals", headers=desk,
                      json={"slot_id": replacement, "expected_version": 1})
    assert proposal.status_code == 201, proposal.text
    proposed = proposal.json()
    accept = f"{SCHEDULE}/reschedule-proposals/{proposed['id']}/accept"
    consent = customer | {"Idempotency-Key": uuid4().hex}
    inventory = "/api/v1/resources/" + alternate["id"]

    def catalog() -> set[str]:
        result = c.get(SCHEDULE + "/catalog",
                       params={"tenant_id": owner["X-Tenant-ID"], "day": start.date().isoformat()})
        assert result.status_code == 200, result.text
        return {row["id"] for row in result.json()}

    assert {replacement, unrelated} <= catalog()
    archived = c.patch(inventory, headers=manager, json={"active": False, "expected_version": 1})
    assert archived.status_code == 200, archived.text
    assert replacement not in catalog() and unrelated in catalog()
    rejected = c.post(accept, headers=consent, json={})
    for path, actor in ((bookings, other), (SCHEDULE + "/reception-bookings", desk)):
        unavailable = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex},
                             json={"slot_id": replacement})
        assert unavailable.status_code == 409 and unavailable.json()["code"] == "SLOT_UNAVAILABLE", unavailable.text
    assert rejected.status_code == 409 and rejected.json()["code"] == "SLOT_UNAVAILABLE", rejected.text
    assert c.get(bookings, headers=customer).json() == [original_receipt]

    adjacent = c.post(bookings, headers=other | {"Idempotency-Key": uuid4().hex}, json={"slot_id": unrelated})
    assert adjacent.status_code == 201, adjacent.text
    restored = c.patch(inventory, headers=manager,
                       json={"active": True, "expected_version": archived.json()["version"]})
    assert restored.status_code == 200, restored.text
    assert replacement in catalog() and unrelated not in catalog()
    assert c.get(bookings, headers=customer).json() == [original_receipt]
    moved = c.post(accept, headers=consent, json={})
    assert moved.status_code == 201 and moved.json()["slot"]["id"] == replacement, moved.text
    assert c.get(bookings, headers=other).json() == [adjacent.json()]
    archived_again = c.patch(inventory, headers=manager,
                             json={"active": False, "expected_version": restored.json()["version"]})
    assert archived_again.status_code == 200, archived_again.text
    replay = c.post(accept, headers=consent, json={})
    assert replay.status_code == 201 and replay.json()["id"] == moved.json()["id"], replay.text


@pytest.mark.parametrize("overlap_us", [0, 1], ids=["exact-local-midnight", "buffer-extends-past-midnight"])
def test_rolling_shared_room_respects_prior_day_buffer_without_affecting_next_room(
    schedule_client: TestClient, overlap_us: int,
) -> None:
    from datetime import time
    from zoneinfo import ZoneInfo

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, original_provider = setup(c, timezone=zone.key)
    previous_customer, next_customer = login(c), login(c)
    branch = _branch(c, owner, "Synthetic late-shift branch")
    shared = _resource(c, owner, branch["id"], "Shared treatment room")
    independent = _resource(c, owner, branch["id"], "Independent treatment room")
    shared_provider = original_provider | professional(c, owner, "Next shift professional")
    independent_provider = original_provider | professional(c, owner, "Independent room professional")
    day = datetime.now(zone).date() + timedelta(days=3)
    midnight = datetime.combine(day, time.min, zone)
    assert midnight.astimezone(UTC).date() != day
    earlier = c.post(SLOTS, headers=owner, json=original_provider | assign(branch, shared) | {
        "starts_at": (midnight - timedelta(minutes=40) + timedelta(microseconds=overlap_us)).isoformat(),
        "published": True, "buffer_min": 10,
    })
    assert earlier.status_code == 201, earlier.text
    assert datetime.fromisoformat(earlier.json()["ends_at"]) == midnight + timedelta(microseconds=overlap_us)
    bookings = SCHEDULE + "/bookings"
    previous_visit = c.post(bookings, headers=previous_customer | {"Idempotency-Key": uuid4().hex},
                            json={"slot_id": earlier.json()["id"]})
    assert previous_visit.status_code == 201, previous_visit.text

    overnight_rule = {"first_date": day.isoformat(), "opens": "00:00", "closes": "01:00",
                      "weekdays": [day.weekday()], "horizon_days": 7, "buffer_min": 0}

    def generate(provider: dict, resource: dict) -> dict:
        result = c.post(SCHEDULE + "/recurring", headers=owner,
                        json=provider | assign(branch, resource) | overnight_rule)
        assert result.status_code == 201, result.text
        return result.json()

    shared_rule = generate(shared_provider, shared)
    next_room_rule = generate(independent_provider, independent)
    assert (shared_rule["created"], shared_rule["conflicts"]) == (2 - overlap_us, overlap_us)
    assert (next_room_rule["created"], next_room_rule["conflicts"]) == (2, 0)
    slots = c.get(SLOTS, headers=owner, params={"day": day})
    assert slots.status_code == 200, slots.text
    found = {(row["professional_id"], datetime.fromisoformat(row["starts_at"])): row["id"] for row in slots.json()}
    assert ((shared_provider["professional_id"], midnight) in found) is (overlap_us == 0)
    assert (shared_provider["professional_id"], midnight + timedelta(minutes=30)) in found
    unrelated_visit = c.post(bookings, headers=next_customer | {"Idempotency-Key": uuid4().hex},
                             json={"slot_id": found[independent_provider["professional_id"], midnight]})
    assert unrelated_visit.status_code == 201, unrelated_visit.text
    assert c.get(bookings, headers=previous_customer).json() == [previous_visit.json()]
    assert c.get(bookings, headers=next_customer).json() == [unrelated_visit.json()]


def test_split_hours_generation_is_atomic_around_booked_equipment(schedule_client: TestClient) -> None:
    from test_customer_reschedule import book, slot

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    patient, new_customer = login(c), login(c)
    branch = _branch(c, owner, "Split-hours practice")
    shared = _resource(c, owner, branch["id"], "Shared treatment room")
    equipped = assign(branch, shared)
    other = fields | professional(c, owner, "Independent shift clinician")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    day = start.date().isoformat()
    existing_slot = slot(c, owner, other | equipped, start + timedelta(minutes=90))
    reserved = book(c, patient, existing_slot)
    payload = fields | equipped | {
        "first_date": day, "last_date": day, "opens": "09:00", "closes": "12:00",
        "weekdays": [start.weekday()], "buffer_min": 0, "break_start": "10:00", "break_end": "10:30",
    }

    def calendar() -> dict[str, dict]:
        reply = c.get(SLOTS, headers=owner, params={"day": day})
        assert reply.status_code == 200, reply.text
        return {row["id"]: row for row in reply.json()}

    before = calendar()
    rejected = c.post(SLOTS + "/generate", headers=owner, json=payload)
    assert (rejected.status_code, rejected.json()["code"]) == (409, "OVERLAPPING_SLOT"), rejected.text
    assert calendar() == before  # The morning rows scheduled before the conflict did not commit.

    selected = payload | {"break_end": "11:00"}
    generated = c.post(SLOTS + "/generate", headers=owner, json=selected)
    assert generated.status_code == 201, generated.text
    assert generated.json() == {"created": 4, "existing": 0, "skipped_past": 0}
    after = calendar()
    assert after[existing_slot] == before[existing_slot]
    new = [row for id_, row in after.items() if id_ != existing_slot]
    assert [datetime.fromisoformat(row["starts_at"]) for row in new] == [
        start + timedelta(minutes=i) for i in (0, 30, 120, 150)
    ]
    replay = c.post(SLOTS + "/generate", headers=owner, json=selected)
    assert replay.status_code == 201 and replay.json() == {"created": 0, "existing": 4, "skipped_past": 0}, replay.text
    assert calendar() == after
    following = book(c, new_customer, new[2]["id"])
    assert datetime.fromisoformat(following["slot"]["starts_at"]) == datetime.fromisoformat(reserved["slot"]["ends_at"])
    assert c.get(SCHEDULE + "/bookings", headers=patient).json() == [reserved]


def test_rolling_resume_needs_explicit_healthy_equipment_without_moving_booked_visit(schedule_client: TestClient) -> None:
    from test_customer_reschedule import book, slot

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    patient, adjacent, new_customer = (login(c) for _ in range(3))
    branch = _branch(c, owner, "Synthetic radiation clinic")
    primary, replacement = [_resource(c, owner, branch["id"], name) for name in ("Original equipment", "Backup equipment")]
    day_start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    day = day_start.date().isoformat()
    rules = SCHEDULE + "/recurring"
    policy = {"first_date": day, "opens": "09:00", "closes": "10:00",
              "weekdays": [day_start.weekday()], "horizon_days": 7, "buffer_min": 0}
    created = c.post(rules, headers=owner, json=fields | assign(branch, primary) | policy)
    assert created.status_code == 201 and created.json()["created"] == 2, created.text
    path = f"{rules}/{created.json()['id']}"

    def available() -> list[dict]:
        response = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day})
        assert response.status_code == 200, response.text
        return response.json()

    original, spare = available()
    kept = book(c, patient, original["id"])
    independent = fields | professional(c, owner, "Independent clinician")
    neighbor = book(c, adjacent, slot(c, owner, independent, day_start + timedelta(hours=2)))
    assert c.post(path + "/stop", headers=owner).status_code == 200
    archived = c.patch(f"/api/v1/resources/{primary['id']}", headers=owner,
                       json={"active": False, "expected_version": 1})
    assert archived.status_code == 200, archived.text
    assert available() == []
    refused = c.post(path + "/resume", headers=owner)
    assert refused.status_code == 404, refused.text
    assert available() == []

    revised = c.patch(path, headers=owner, json=policy | assign(branch, replacement) | {
        "opens": "10:00", "closes": "10:30",
    })
    assert revised.status_code == 200 and not revised.json()["active"], revised.text
    assert revised.json()["resource_id"] == replacement["id"] and available() == []
    resumed = c.post(path + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["created"] == 1, resumed.text
    [new] = available()
    assert new["id"] not in {original["id"], spare["id"]}
    assert datetime.fromisoformat(new["starts_at"]) == day_start + timedelta(hours=1)
    with Session(c.app.state.engine) as db:
        generated = db.get(ScheduleSlot, UUID(new["id"]))
        assert generated is not None and generated.resource_id == UUID(replacement["id"])
    added = book(c, new_customer, new["id"])
    assert added["token_number"] == neighbor["token_number"] + 1
    assert c.get(SCHEDULE + "/bookings", headers=patient).json() == [kept]
    assert c.get(SCHEDULE + "/bookings", headers=adjacent).json() == [neighbor]
