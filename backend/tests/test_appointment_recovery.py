from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import appointment_recovery
from app.appointment_recovery import find_recovery_options, install_appointment_recovery_routes
from app.main import ApiError
from app.models import Membership, RescheduleProposal, ScheduleBooking
from test_locations import _branch, _resource
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture
SCHEDULE = "/api/v1/schedule"


def _actor(db: Session, tenant: UUID) -> UUID:
    actor = db.scalar(select(Membership.user_id).where(
        Membership.tenant_id == tenant, Membership.role == "owner",
    ))
    assert actor is not None
    return actor


def _slot(
    client: TestClient, headers: dict[str, str], fields: dict[str, str], at: datetime, *,
    allocation: str = "appointment", published: bool = True, buffer: int = 0,
) -> UUID:
    result = client.post(SCHEDULE + "/slots", headers=headers, json=fields | {
        "starts_at": at.isoformat(), "published": published, "allocation": allocation, "buffer_min": buffer,
    })
    assert result.status_code == 201, result.text
    return UUID(result.json()["id"])


def _booking(
    client: TestClient, headers: dict[str, str], slot_id: UUID, *, deadline: datetime | None = None,
) -> UUID:
    data = {"slot_id": str(slot_id)}
    if deadline is not None:
        data["deadline"] = deadline.isoformat()
    result = client.post(SCHEDULE + "/bookings", headers=headers | {"Idempotency-Key": uuid4().hex}, json=data)
    assert result.status_code == 201, result.text
    return UUID(result.json()["id"])


def test_recovery_filters_actual_capacity_and_does_not_change_booking(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    router = c.app.router
    if not any(getattr(route, "path", "").endswith("/recovery-options") for route in router.routes):
        monkeypatch.setattr(router, "routes", list(router.routes))
        install_appointment_recovery_routes(c.app)
    owner, fields = setup(c, timezone="UTC")
    tenant = UUID(owner["X-Tenant-ID"])
    customer = login(c)
    other, other_fields = setup(c, timezone="UTC")
    foreign_tenant = UUID(other["X-Tenant-ID"])
    professional = c.post(SCHEDULE + "/professionals", headers=owner,
                          json={"name": "Backup professional", "specialty": "Test"})
    assert professional.status_code == 201, professional.text
    backup = fields | {"professional_id": professional.json()["id"]}

    now = datetime.now(UTC)
    day = (now + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    original_slot = _slot(c, owner, fields, day)
    booking = _booking(c, customer, original_slot, deadline=day + timedelta(hours=4))
    first = _slot(c, owner, backup, day + timedelta(minutes=45))
    second = _slot(c, owner, backup, day + timedelta(minutes=90), buffer=15)
    held = _slot(c, owner, backup, day + timedelta(hours=2, minutes=45))
    waitlist = "/api/v1/appointment-waitlist"
    joined = c.post(waitlist, headers=login(c),
                    json={"service_id": fields["service_id"], "day": day.date().isoformat()})
    assert joined.status_code == 201, joined.text
    offer = c.post(waitlist + "/staff/offers", headers=owner | {"Idempotency-Key": uuid4().hex},
                   json={"slot_id": str(held)})
    assert offer.status_code == 201, offer.text
    taken = _slot(c, owner, backup, day + timedelta(hours=3, minutes=15))
    _booking(c, login(c), taken)
    overlapping = _slot(c, owner, backup, day + timedelta(hours=2, minutes=15))
    foreign_slot = _slot(c, other, other_fields, day + timedelta(hours=2, minutes=15))
    _booking(c, customer, foreign_slot)
    _slot(c, owner, backup, day + timedelta(hours=5))
    _slot(c, owner, backup, day + timedelta(hours=6), published=False)
    _slot(c, owner, fields, day + timedelta(hours=1), allocation="walk_in", published=False)
    same_provider = _slot(c, owner, fields, day + timedelta(hours=2))
    late = _slot(c, owner, backup, day + timedelta(hours=3, minutes=45))

    path = f"{SCHEDULE}/reception-bookings/{booking}/recovery-options"
    assert c.get(path, params={"cause": "staff_absence"}).status_code == 401
    assert c.get(path, headers=other, params={"cause": "staff_absence"}).status_code == 404
    assert c.get(path, headers=owner, params={"cause": "unknown"}).status_code == 422
    assert c.get(path, headers=owner, params={"cause": "staff_absence", "limit": 11}).status_code == 422
    response = c.get(path, headers=owner, params={"cause": "staff_absence", "limit": 1})
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    assert set(response.json()) == {"booking_id", "expected_version", "options"}
    assert [row["slot_id"] for row in response.json()["options"]] == [str(first)]
    candidate = response.json()["options"][0]
    for key in ("starts_at", "estimated_finish", "upper_finish"):
        assert candidate[key].endswith("Z")

    with Session(c.app.state.engine) as db:
        actor = _actor(db, tenant)
        foreign_actor = _actor(db, foreign_tenant)
        with pytest.raises(ApiError) as unauthorized:
            find_recovery_options(db, tenant, foreign_actor, booking, "staff_absence", now=now)
        assert unauthorized.value.status == 404
        with pytest.raises(ApiError) as wrong_booking:
            find_recovery_options(db, foreign_tenant, foreign_actor, booking, "staff_absence", now=now)
        assert wrong_booking.value.status == 404

        # Same provider, walk-in, past-deadline, occupied and customer-conflicting slots are not alternatives.
        plans = find_recovery_options(db, tenant, actor, booking, "staff_absence", now=now)
        assert [o.slot_id for o in plans.options] == [first, second, late]
        assert [o.deadline_risk for o in plans.options] == ["on_track", "on_track", "at_risk"]
        assert plans.expected_version == 1
        assert find_recovery_options(db, tenant, actor, booking, "staff_absence", limit=1, now=now).options == [
            plans.options[0],
        ]
        option_ids = {o.slot_id for o in plans.options}
        assert not {held, taken, same_provider, overlapping, foreign_slot} & option_ids
        assert db.scalar(select(RescheduleProposal.id).where(RescheduleProposal.booking_id == booking)) is None
        readback = db.get(ScheduleBooking, booking)
        assert readback is not None and readback.status == "confirmed" and readback.slot_id == original_slot

    # An additional active booking before a candidate now exceeds this test's
    # tiny cap. The real query must refuse estimates instead of hiding workload.
    earlier = _slot(c, owner, backup, day)
    _booking(c, login(c), earlier)
    monkeypatch.setattr(appointment_recovery, "MAX_ACTIVE_FORECAST_ROWS", 1)
    capped = c.get(path, headers=owner, params={"cause": "staff_absence"})
    assert capped.status_code == 503, capped.text
    as_json = capped.json()
    assert as_json["code"] == "RECOVERY_FORECAST_LIMIT"
    assert "manual scheduling" in as_json["message"] and "options" not in as_json
    with Session(c.app.state.engine) as db:
        verified = db.get(ScheduleBooking, booking)
        assert verified is not None and verified.status == "confirmed" and verified.slot_id == original_slot


def test_equipment_recovery_requires_active_distinct_assigned_equipment(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    tenant = UUID(owner["X-Tenant-ID"])
    customer = login(c)
    branch = _branch(c, owner, "Recovery branch")
    failed = _resource(c, owner, branch["id"], "Broken equipment")
    compatible = _resource(c, owner, branch["id"], "Active equipment")
    archived = _resource(c, owner, branch["id"], "Inactive equipment")
    now = datetime.now(UTC)
    start = (now + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)

    def assigned(resource_id: str, offset: int) -> UUID:
        return _slot(c, owner, fields | {"branch_id": branch["id"], "resource_id": resource_id},
                     start + timedelta(hours=offset))

    booking = _booking(c, customer, assigned(failed["id"], 0))
    assigned(failed["id"], 1)
    _slot(c, owner, fields, start + timedelta(hours=2))
    assigned(archived["id"], 3)
    active = assigned(compatible["id"], 4)
    next_day = assigned(compatible["id"], 24)
    archive = c.patch("/api/v1/resources/" + archived["id"], headers=owner,
                      json={"expected_version": 1, "active": False})
    assert archive.status_code == 200, archive.text
    closure = c.put(SCHEDULE + "/appointment-closures", headers=owner,
                    json={"day": (start.date() + timedelta(days=1)).isoformat()})
    assert closure.status_code == 200, closure.text

    with Session(c.app.state.engine) as db:
        recovery = find_recovery_options(db, tenant, _actor(db, tenant), booking, "equipment_failure", now=now)
        assert [option.slot_id for option in recovery.options] == [active]
        assert all(option.slot_id != next_day for option in recovery.options)
        assert recovery.options[0].branch == branch["name"]


def test_reported_closure_avoids_original_business_day_without_writing(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="Asia/Kolkata")
    tenant = UUID(owner["X-Tenant-ID"])
    now = datetime.now(UTC)
    day = (now + timedelta(days=2)).replace(hour=16, minute=0, second=0, microsecond=0)
    original = _slot(c, owner, fields, day)
    booking = _booking(c, login(c), original)
    same_day = _slot(c, owner, fields, day + timedelta(hours=1))
    next_day = _slot(c, owner, fields, day + timedelta(hours=3))
    with Session(c.app.state.engine) as db:
        actor = _actor(db, tenant)
        delay = find_recovery_options(db, tenant, actor, booking, "delay", now=now)
        assert [option.slot_id for option in delay.options] == [same_day, next_day]
        closure = find_recovery_options(db, tenant, actor, booking, "closure", now=now)
        assert [option.slot_id for option in closure.options] == [next_day]
        with pytest.raises(ApiError) as missing:
            find_recovery_options(db, tenant, actor, booking, "equipment_failure", now=now)
        assert missing.value.status == 422
        assert db.scalar(select(RescheduleProposal.id).where(RescheduleProposal.booking_id == booking)) is None
        row = db.get(ScheduleBooking, booking)
        assert row is not None and row.slot_id == original and row.version == 1


def test_one_branch_closure_keeps_same_day_choices_and_requires_consent(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer = login(c)
    other_customer = login(c)
    closed = _branch(c, owner, "Temporarily closed branch")
    unsafe = _branch(c, owner, "Unavailable alternate")
    open_branch = _branch(c, owner, "Open alternate")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)

    def interval(offset: int, branch: dict | None) -> UUID:
        return _slot(c, owner, fields | ({"branch_id": branch["id"]} if branch else {}),
                     start + timedelta(hours=offset))

    original = interval(0, closed)
    interval(1, closed)
    unspecified = interval(2, None)
    unavailable = interval(3, unsafe)
    alternate = interval(4, open_branch)
    booking = _booking(c, customer, original)
    no_branch_booking = _booking(c, other_customer, unspecified)
    path = f"{SCHEDULE}/reception-bookings/{booking}"
    absent = c.get(f"{SCHEDULE}/reception-bookings/{no_branch_booking}/recovery-options",
                   headers=owner, params={"cause": "branch_closure"})
    assert absent.status_code == 422 and absent.json()["code"] == "BRANCH_NOT_ASSIGNED"
    choices = c.get(f"{path}/recovery-options", headers=owner, params={"cause": "branch_closure"})
    assert choices.status_code == 200, choices.text
    assert [(row["slot_id"], row["branch"]) for row in choices.json()["options"]] == [
        (str(unavailable), unsafe["name"]), (str(alternate), open_branch["name"]),
    ]
    assert c.get(f"{SCHEDULE}/reschedule-proposals", headers=customer).json() == []

    archive = c.patch("/api/v1/branches/" + unsafe["id"], headers=owner,
                      json={"expected_version": 1, "active": False})
    assert archive.status_code == 200, archive.text
    refreshed = c.get(f"{path}/recovery-options", headers=owner, params={"cause": "branch_closure"}).json()
    assert [row["slot_id"] for row in refreshed["options"]] == [str(alternate)]
    refused = c.post(f"{path}/proposals", headers=owner,
                     json={"slot_id": str(unavailable), "expected_version": 1})
    assert refused.status_code == 409 and refused.json()["code"] == "SLOT_UNAVAILABLE"
    sent = c.post(f"{path}/proposals", headers=owner, json={"slot_id": str(alternate), "expected_version": 1})
    assert sent.status_code == 201, sent.text
    assert sent.json()["current"]["branch_name"] == closed["name"]
    assert sent.json()["replacement"]["branch_name"] == open_branch["name"]
    before = c.get(f"{SCHEDULE}/bookings", headers=customer).json()
    assert len(before) == 1 and before[0]["status"] == "confirmed" and before[0]["slot"]["id"] == str(original)

    accept = f"{SCHEDULE}/reschedule-proposals/{sent.json()['id']}/accept"
    outsider = c.post(accept, headers=other_customer | {"Idempotency-Key": uuid4().hex}, json={})
    assert outsider.status_code == 404
    accepted = c.post(accept, headers=customer | {"Idempotency-Key": uuid4().hex}, json={})
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["slot"]["id"] == str(alternate)
