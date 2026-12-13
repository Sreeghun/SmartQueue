from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schedule_api
from app.main import app
from app.models import ScheduleBooking, ScheduleEvent, WorkspaceAudit
from test_customer_reschedule import book, key, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
SCHEDULE = "/api/v1/schedule"
REDEEM = f"{SCHEDULE}/appointment-check-in"


def appointment(c: TestClient) -> tuple[dict, dict, dict, dict, str]:
    now = datetime.now(UTC)
    timezone = "UTC" if now.hour < 22 else "America/New_York"
    staff, ids = setup(c, timezone=timezone)
    customer = login(c)
    booking = book(c, customer, slot(c, staff, ids, now + timedelta(hours=1)))
    return staff, ids, customer, booking, f"{SCHEDULE}/bookings/{booking['id']}/check-in-code"


def issue(c: TestClient, customer: dict, path: str) -> dict:
    response = c.post(path, headers=customer)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    result = response.json()
    assert set(result) == {"code", "expires_at"}
    return result


def staff_session(c: TestClient, owner: dict, role: str) -> dict:
    address = {"channel": "email", "identifier": f"qa+{uuid4().hex}@example.com"}
    invitation = c.post("/api/v1/staff/invitations", headers=owner, json=address | {"role": role})
    assert invitation.status_code == 201
    challenge = c.post("/api/v1/auth/register", json=address)
    assert challenge.status_code == 202
    web = {"Origin": "https://winterfell.test", "X-Winterfell-Web": "1"}
    session = c.post("/api/v1/auth/web/verify-otp", headers=web,
                     json={"challenge_id": challenge.json()["challenge_id"], "code": "640625"})
    assert session.status_code == 200
    staff = web | {"Cookie": session.headers["set-cookie"].split(";", 1)[0],
                   "X-Winterfell-Session": session.json()["session_id"], "X-Tenant-ID": owner["X-Tenant-ID"]}
    accepted = c.post(f"/api/v1/account/invitations/{invitation.json()['id']}/accept", headers=staff)
    assert accepted.status_code == 200
    return staff


def test_scope_preview_rotation_and_atomic_redemption(schedule_client: TestClient) -> None:
    c = schedule_client
    staff, _, customer, booking, path = appointment(c)
    outsider = login(c)
    foreign_staff, _ = setup(c)
    receptionist = staff_session(c, staff, "receptionist")
    counter = staff_session(c, staff, "counter_staff")
    assert c.post(path).status_code == 401
    assert c.post(path, headers=outsider).status_code == 404
    assert c.post(path, headers=staff).status_code == 404
    original = {"code": issue(c, customer, path)["code"]}
    code = {"code": issue(c, customer, path)["code"]}
    assert c.post(REDEEM, headers=staff, json=original).status_code == 409
    assert c.post(REDEEM, json=code).status_code == 401
    assert c.post(REDEEM, headers=customer | {"X-Tenant-ID": staff["X-Tenant-ID"]}, json=code).status_code == 404
    assert c.post(REDEEM, headers=foreign_staff, json=code).status_code == 409
    assert c.post(REDEEM, headers=counter, json=code).status_code == 403
    assert c.post(REDEEM, headers=staff, json={"code": "Ticket " + "A" * 43}).status_code == 422
    preview = c.post(f"{REDEEM}/preview", headers=receptionist, json=code)
    assert preview.status_code == 200, preview.text
    assert set(preview.json()) == {"token_number", "service", "starts_at", "timezone"}
    assert preview.json()["token_number"] == booking["token_number"]
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"

    def redeem(_: int) -> int:
        response = c.post(REDEEM, headers=receptionist, json=code)
        if response.status_code == 200:
            updated = response.json()
            assert (updated["status"], updated["version"]) == ("checked_in", booking["version"] + 1)
        return response.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(redeem, range(2))) == [200, 409]
    assert c.post(REDEEM, headers=staff, json=code).status_code == 409
    with Session(app.state.engine) as db:
        row = db.get(ScheduleBooking, UUID(booking["id"]))
        assert row is not None and row.check_in_digest is None
        events = list(db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.tenant_id == UUID(staff["X-Tenant-ID"]),
            WorkspaceAudit.action == "appointment_qr_checked_in",
        )))
        assert len(events) == 1


def test_expiry_changes_and_manual_fallback(schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    c = schedule_client
    staff, _, customer, booking, path = appointment(c)
    issued = issue(c, customer, path)

    class ExpiredClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.fromisoformat(issued["expires_at"]) + timedelta(seconds=1)

    with monkeypatch.context() as clock:
        clock.setattr(schedule_api, "datetime", ExpiredClock)
        assert c.post(REDEEM, headers=staff, json={"code": issued["code"]}).status_code == 409
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"
    code = {"code": issue(c, customer, path)["code"]}
    manual_path = f"{SCHEDULE}/reception-bookings/{booking['id']}"
    assert c.patch(manual_path, headers=staff, json={"action": "check_in", "expected_version": 1}).status_code == 200
    assert c.post(REDEEM, headers=staff, json=code).status_code == 409
    assert c.post(path, headers=customer).status_code == 409

    staff, _, customer, booking, path = appointment(c)
    code = {"code": issue(c, customer, path)["code"]}
    assert c.patch(f"{SCHEDULE}/bookings/{booking['id']}", headers=customer,
                   json={"action": "cancel", "expected_version": 1}).status_code == 200
    assert c.post(REDEEM, headers=staff, json=code).status_code == 409


def test_reschedule_invalidates_old_code(schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    from test_locations import _branch
    from test_slot_assignments import professional

    c = schedule_client
    staff, ids, customer, booking, path = appointment(c)
    code = {"code": issue(c, customer, path)["code"]}
    desk = staff_session(c, staff, "receptionist")
    neighbor = login(c)
    branch = _branch(c, staff, "Synthetic replacement branch")
    alternate = ids | professional(c, staff, "Synthetic replacement clinician") | {"branch_id": branch["id"]}
    next_start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=16, minute=0, second=0, microsecond=0)
    new_slot = slot(c, staff, alternate, next_start)
    neighboring_slot = slot(c, staff, alternate, next_start + timedelta(hours=1))
    untouched = book(c, neighbor, neighboring_slot)
    move = c.post(f"{SCHEDULE}/bookings/{booking['id']}/reschedule", headers=key(customer),
                  json={"slot_id": new_slot, "expected_version": booking["version"]})
    assert move.status_code == 201, move.text
    assert c.post(REDEEM, headers=staff, json=code).status_code == 409
    assert c.post(path, headers=customer).status_code == 409

    # At the new visit, reception previews the newly issued exact slot and
    # then explicitly checks in and starts only that replacement.
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return next_start.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    replacement = move.json()
    bookings = SCHEDULE + "/bookings"
    new_code = issue(c, customer, f"{bookings}/{replacement['id']}/check-in-code")
    preview = c.post(REDEEM + "/preview", headers=desk, json={"code": new_code["code"]})
    assert preview.status_code == 200, preview.text
    assert (preview.json()["token_number"], datetime.fromisoformat(preview.json()["starts_at"])) == (
        replacement["token_number"], next_start,
    )
    history = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    assert history[booking["id"]]["status"] == "cancelled"
    assert history[replacement["id"]]["status"] == "confirmed"
    checked = c.post(REDEEM, headers=desk, json={"code": new_code["code"]})
    assert checked.status_code == 200 and checked.json()["status"] == "checked_in", checked.text
    started = c.patch(f"{SCHEDULE}/reception-bookings/{replacement['id']}", headers=desk,
                      json={"action": "start", "expected_version": checked.json()["version"]})
    assert started.status_code == 200 and started.json()["status"] == "serving", started.text
    assert (started.json()["slot"]["id"], started.json()["slot"]["branch_name"], started.json()["token_number"]) == (
        new_slot, branch["name"], replacement["token_number"],
    )
    assert c.get(bookings, headers=neighbor).json() == [untouched]


def test_future_appointment_cannot_issue_code(schedule_client: TestClient) -> None:
    c = schedule_client
    staff, ids = setup(c)
    customer = login(c)
    booking = book(c, customer, slot(c, staff, ids, datetime.now(UTC) + timedelta(days=1)))
    assert c.post(f"{SCHEDULE}/bookings/{booking['id']}/check-in-code", headers=customer).status_code == 409


def test_qr_start_preserves_early_and_busy_bookings_then_starts_exactly_once(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids, customer, booking, path = appointment(c)
    receptionist = staff_session(c, owner, "receptionist")
    counter = staff_session(c, owner, "counter_staff")
    foreign_owner, _ = setup(c)
    start = datetime.fromisoformat(booking["slot"]["starts_at"])
    earlier = book(c, login(c), slot(c, owner, ids, start - timedelta(minutes=45)))
    manual = f"{SCHEDULE}/reception-bookings/{booking['id']}"
    early_payload = {"code": issue(c, customer, path)["code"], "start_service": True}
    too_early = c.post(REDEEM, headers=receptionist, json=early_payload)
    assert too_early.status_code == 409
    assert c.post(f"{REDEEM}/preview", headers=receptionist, json={"code": early_payload["code"]}).status_code == 200
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"

    class AtStart(datetime):
        @classmethod
        def now(cls, tz=None):
            return start.astimezone(tz) if tz is not None else start.replace(tzinfo=None)

    monkeypatch.setattr(schedule_api, "datetime", AtStart)
    payload = {"code": issue(c, customer, path)["code"], "start_service": True}
    assert c.post(REDEEM, headers=foreign_owner, json=payload).status_code == 409
    assert c.post(REDEEM, headers=counter, json=payload).status_code == 403
    assert c.post(REDEEM, headers=receptionist, json=payload | {"start_service": "true"}).status_code == 422
    assert c.patch(manual, headers=receptionist,
                   json={"action": "start", "expected_version": booking["version"]}).status_code == 409
    blocked = c.post(REDEEM, headers=receptionist, json=payload)
    assert blocked.status_code == 409
    assert "earlier appointment" in blocked.text
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"
    assert c.patch(f"{SCHEDULE}/reception-bookings/{earlier['id']}", headers=receptionist,
                   json={"action": "cancel", "expected_version": earlier["version"]}).status_code == 200

    def redeem(_: int) -> int:
        response = c.post(REDEEM, headers=receptionist, json=payload)
        if response.status_code == 200:
            updated = response.json()
            assert (updated["status"], updated["version"]) == ("serving", booking["version"] + 1)
            assert datetime.fromisoformat(updated["actual_start"]) == start
        return response.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(redeem, range(2))) == [200, 409]
    with Session(app.state.engine) as db:
        booking_id = UUID(booking["id"])
        row = db.get(ScheduleBooking, booking_id)
        assert row is not None and row.check_in_digest is None and row.status == "serving"
        assert row.expected_end == start + timedelta(minutes=booking["slot"]["duration_min"])
        assert list(db.scalars(select(ScheduleEvent.action).where(
            ScheduleEvent.booking_id == booking_id, ScheduleEvent.action == "start",
        ))) == ["start"]
        events = list(db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.tenant_id == UUID(owner["X-Tenant-ID"]),
            WorkspaceAudit.action == "appointment_qr_started",
        )))
        assert len(events) == 1


def test_advance_code_can_be_saved_but_only_redeemed_on_the_business_day(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    staff, ids = setup(c, timezone="Asia/Kolkata")
    foreign_staff, _ = setup(c)
    customer, outsider = login(c), login(c)
    starts = (datetime.now(UTC) + timedelta(days=2)).replace(hour=11, minute=0, second=0, microsecond=0)
    booking = book(c, customer, slot(c, staff, ids, starts))
    path = f"{SCHEDULE}/bookings/{booking['id']}/check-in-code"
    early = {"appointment_day": "true"}
    assert c.post(path, headers=customer).status_code == 409
    assert c.post(path, params=early, headers=outsider).status_code == 404
    first = c.post(path, params=early, headers=customer)
    second = c.post(path, params=early, headers=customer)
    assert first.status_code == second.status_code == 200, second.text
    assert second.headers["cache-control"] == "no-store"
    assert set(second.json()) == {"code", "valid_from", "expires_at"}
    assert first.json()["code"] != second.json()["code"]
    assert datetime.fromisoformat(second.json()["valid_from"]) == starts.replace(hour=0) - timedelta(hours=5, minutes=30)
    assert datetime.fromisoformat(second.json()["expires_at"]) - datetime.fromisoformat(second.json()["valid_from"]) == timedelta(days=1)
    body = {"code": second.json()["code"]}
    assert c.post(f"{REDEEM}/preview", headers=staff, json=body).status_code == 409
    assert c.post(REDEEM, headers=staff, json=body | {"start_service": True}).status_code == 409
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["version"] == booking["version"]

    class VisitClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return starts if tz is None else starts.astimezone(tz)

    with monkeypatch.context() as clock:
        clock.setattr(schedule_api, "datetime", VisitClock)
        assert c.post(f"{REDEEM}/preview", headers=foreign_staff, json=body).status_code == 409
        assert c.post(REDEEM, headers=staff, json={"code": first.json()["code"]}).status_code == 409
        preview = c.post(f"{REDEEM}/preview", headers=staff, json=body)
        assert preview.status_code == 200
        assert c.get(f"{SCHEDULE}/bookings", headers=customer).json()[0]["status"] == "confirmed"
        redemption = c.post(REDEEM, headers=staff, json=body | {"start_service": True})
        assert redemption.status_code == 200, redemption.text
        assert redemption.json()["status"] == "serving"
        assert c.post(REDEEM, headers=staff, json=body).status_code == 409


def test_closing_booking_date_after_scan_preserves_existing_arrival_and_service(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids, customer, existing, path = appointment(c)
    reception = staff_session(c, owner, "receptionist")
    starts = datetime.fromisoformat(existing["slot"]["starts_at"])
    day = starts.astimezone(ZoneInfo(existing["slot"]["timezone"])).date().isoformat()
    later = slot(c, owner, ids, starts + timedelta(minutes=35))
    booking_path = f"{SCHEDULE}/bookings"
    scan = {"code": issue(c, customer, path)["code"]}
    reviewed = c.post(f"{REDEEM}/preview", headers=reception, json=scan)
    assert reviewed.status_code == 200, reviewed.text
    assert reviewed.json()["token_number"] == existing["token_number"]
    assert c.get(booking_path, headers=customer).json() == [existing]

    closed = c.put(f"{SCHEDULE}/appointment-closures", headers=owner, json={"day": day})
    assert closed.status_code == 200 and closed.json()["closed"] is True, closed.text
    unrelated = login(c)
    denied = c.post(booking_path, headers=key(unrelated), json={"slot_id": later})
    assert denied.status_code == 409 and denied.json()["code"] == "SLOT_UNAVAILABLE", denied.text
    assert c.get(booking_path, headers=unrelated).json() == []
    preview_again = c.post(f"{REDEEM}/preview", headers=reception, json=scan)
    assert preview_again.status_code == 200 and preview_again.json() == reviewed.json()
    assert c.get(booking_path, headers=customer).json() == [existing]

    checked = c.post(REDEEM, headers=reception, json=scan)
    assert checked.status_code == 200, checked.text
    assert (checked.json()["id"], checked.json()["slot"]["id"], checked.json()["status"]) == (
        existing["id"], existing["slot"]["id"], "checked_in",
    )
    assert c.post(f"{REDEEM}/preview", headers=reception, json=scan).status_code == 409
    assert c.post(REDEEM, headers=reception, json=scan).status_code == 409
    at = starts

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return at.astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(schedule_api, "datetime", Clock)
        staff_booking = f"{SCHEDULE}/reception-bookings/{existing['id']}"
        started = c.patch(staff_booking, headers=reception,
                          json={"action": "start", "expected_version": checked.json()["version"]})
        assert started.status_code == 200 and started.json()["status"] == "serving", started.text
        at = starts + timedelta(minutes=30)
        completed = c.patch(staff_booking, headers=reception,
                            json={"action": "complete", "expected_version": started.json()["version"]})
        assert completed.status_code == 200 and completed.json()["status"] == "completed", completed.text

    final, = c.get(booking_path, headers=customer).json()
    assert (final["id"], final["slot"]["id"], final["status"], final["version"]) == (
        existing["id"], existing["slot"]["id"], "completed", existing["version"] + 3,
    )
    assert c.get(f"{SCHEDULE}/appointment-closures", headers=owner).json()["days"] == [day]


def test_two_receptionists_start_checked_in_visit_once_at_scheduled_time(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _, customer, booking, path = appointment(c)
    first, second = [staff_session(c, owner, "receptionist") for _ in range(2)]
    qr = {"code": issue(c, customer, path)["code"]}
    checked = c.post(REDEEM, headers=first, json=qr)
    assert checked.status_code == 200
    visit = checked.json()
    assert (visit["status"], visit["actual_start"], visit["version"]) == (
        "checked_in", None, booking["version"] + 1,
    )
    starts = datetime.fromisoformat(booking["slot"]["starts_at"])
    at = starts - timedelta(microseconds=1)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return at.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    endpoint = f"{SCHEDULE}/reception-bookings/{booking['id']}"
    payload = {"action": "start", "expected_version": visit["version"]}
    early = c.patch(endpoint, headers=second, json=payload)
    assert early.status_code == 409 and early.json()["code"] == "INVALID_TRANSITION"
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json() == [visit]

    at = starts
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda headers: c.patch(endpoint, headers=headers, json=payload), (first, second)))
    assert sorted(response.status_code for response in responses) == [200, 409]
    served = next(response.json() for response in responses if response.status_code == 200)
    assert next(response.json()["code"] for response in responses if response.status_code == 409) == "STALE_VERSION"
    assert (served["status"], served["version"]) == ("serving", visit["version"] + 1)
    assert datetime.fromisoformat(served["actual_start"]) == starts
    assert c.post(REDEEM, headers=second, json=qr | {"start_service": True}).status_code == 409
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json() == [served]

    with Session(app.state.engine) as db:
        booking_id = UUID(booking["id"])
        row = db.get(ScheduleBooking, booking_id)
        assert row is not None and row.check_in_digest is None and row.status == "serving"
        assert row.expected_end == starts + timedelta(minutes=booking["slot"]["duration_min"])
        actions = list(db.scalars(select(ScheduleEvent.action).where(
            ScheduleEvent.booking_id == booking_id, ScheduleEvent.action.in_(("check_in", "start")),
        )))
        assert sorted(actions) == ["check_in", "start"]


def test_late_arrival_check_in_is_independent_of_another_providers_no_show(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from test_slot_assignments import professional

    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    desk = staff_session(c, owner, "receptionist")
    arriving, absent = login(c), login(c)
    alternate = ids | professional(c, owner, "Independent consultation provider")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=4, minute=30, second=0, microsecond=0)
    arr, no_show = [book(c, customer, slot(c, owner, provider, start))
                    for customer, provider in ((arriving, ids), (absent, alternate))]
    bookings = SCHEDULE + "/bookings"

    class Clock(datetime):
        at: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.at.astimezone(tz)

    Clock.at = start + timedelta(minutes=10)
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    def stable(receipt: dict) -> tuple:
        return (receipt["id"], receipt["token_number"], receipt["version"], receipt["status"],
                receipt["slot"]["id"], receipt["slot"]["starts_at"])

    assert [stable(row) for row in c.get(bookings, headers=arriving).json()] == [stable(arr)]
    assert [stable(row) for row in c.get(bookings, headers=absent).json()] == [stable(no_show)]
    first_code = issue(c, arriving, f"{bookings}/{arr['id']}/check-in-code")["code"]
    second_code = issue(c, absent, f"{bookings}/{no_show['id']}/check-in-code")["code"]
    previous = f"{SCHEDULE}/reception-bookings/{no_show['id']}"
    decision = c.patch(previous, headers=desk, json={"action": "no_show", "expected_version": no_show["version"]})
    assert decision.status_code == 200 and decision.json()["status"] == "no_show", decision.text
    assert c.post(f"{REDEEM}/preview", headers=desk, json={"code": second_code}).status_code == 409
    assert [stable(row) for row in c.get(bookings, headers=arriving).json()] == [stable(arr)]

    preview = c.post(f"{REDEEM}/preview", headers=desk, json={"code": first_code})
    assert preview.status_code == 200 and preview.json()["token_number"] == arr["token_number"], preview.text
    checked = c.post(REDEEM, headers=desk, json={"code": first_code})
    assert checked.status_code == 200 and checked.json()["status"] == "checked_in", checked.text
    incoming = f"{SCHEDULE}/reception-bookings/{arr['id']}"
    started = c.patch(incoming, headers=desk, json={
        "action": "start", "expected_version": checked.json()["version"],
    })
    assert started.status_code == 200 and started.json()["status"] == "serving", started.text
    assert (started.json()["id"], started.json()["token_number"], started.json()["slot"]["id"]) == (
        arr["id"], arr["token_number"], arr["slot"]["id"],
    )
    assert datetime.fromisoformat(started.json()["actual_start"]) == Clock.at
    assert [stable(row) for row in c.get(bookings, headers=absent).json()] == [stable(decision.json())]


def test_two_dependent_check_ins_keep_independent_status_and_original_slots(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from test_booking_groups import dependent
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = staff_session(c, owner, "receptionist")
    customer = login(c)
    profiles = [dependent(c, customer), dependent(c, customer)]
    other = fields | professional(c, owner, "Independent clinician")
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    bookings = SCHEDULE + "/bookings"
    receipts = []
    for scope, profile in zip((fields, other), profiles, strict=True):
        target = slot(c, owner, scope, at)
        result = c.post(bookings, headers=key(customer), json={"slot_id": target, "dependent_id": profile["id"]})
        assert result.status_code == 201, result.text
        receipts.append(result.json())

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return at.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    by_id = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    codes = [issue(c, customer, f"{bookings}/{receipt['id']}/check-in-code")["code"] for receipt in receipts]
    assert len(set(codes)) == 2
    for index in (1, 0):
        receipt = receipts[index]
        preview = c.post(REDEEM + "/preview", headers=desk, json={"code": codes[index]})
        assert preview.status_code == 200, preview.text
        assert preview.json()["token_number"] == receipt["token_number"]
        assert {row["id"]: row for row in c.get(bookings, headers=customer).json()} == by_id
        updated = c.post(REDEEM, headers=desk, json={"code": codes[index]})
        assert updated.status_code == 200 and updated.json()["status"] == "checked_in", updated.text
        fresh = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
        assert fresh[receipts[1 - index]["id"]] == by_id[receipts[1 - index]["id"]]
        assert (fresh[receipt["id"]]["status"], fresh[receipt["id"]]["version"]) == (
            "checked_in", receipt["version"] + 1,
        )
        assert fresh[receipt["id"]]["slot"]["id"] == receipt["slot"]["id"]
        assert fresh[receipt["id"]]["dependent"] == profiles[index]
        by_id = fresh
