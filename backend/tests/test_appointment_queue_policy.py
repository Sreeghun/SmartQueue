"""Tenant policy, booking transitions and fairness on disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schedule_api
from app.appointment_queue_policy import PATH
from app.models import WorkspaceAudit
from test_appointment_check_in import staff_session
from test_customer_reschedule import book, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def settings(arrival: int = 10, recovery: int = 10, version: int = 1) -> dict:
    return {"arrival_grace_minutes": arrival, "business_recovery_grace_minutes": recovery, "version": version}


def request(arrival: int, recovery: int, version: int = 1) -> dict:
    payload = settings(arrival, recovery, version)
    payload["expected_version"] = payload.pop("version")
    return payload


def test_owner_manager_scoped_policy_versions_and_audit(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other_owner, _ = setup(c)
    manager = staff_session(c, owner, "manager")
    receptionist = staff_session(c, owner, "receptionist")
    outsider = login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]}
    assert c.get(PATH).status_code == 401
    assert c.get(PATH, headers=outsider).status_code == 404
    assert c.get(PATH, headers=receptionist).status_code == 403
    assert c.put(PATH, headers=receptionist, json=request(20, 30)).status_code == 403
    assert c.get(PATH, headers=owner).json() == settings()
    assert c.get(PATH, headers=owner).headers["Cache-Control"] == "no-store"
    assert c.put(PATH, headers=owner, json=request(10, 10)).json() == settings()
    for body in (request(4, 10), request(20, 9), request(121, 120), request(5, 121)):
        assert c.put(PATH, headers=owner, json=body).status_code == 422

    def write(actor: dict, body: dict) -> int:
        return c.put(PATH, headers=actor, json=body).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(write, owner, request(5, 30)), pool.submit(write, manager, request(20, 120))]
        assert sorted(result.result() for result in results) == [200, 409]
    effective = c.get(PATH, headers=manager).json()
    assert effective in (settings(5, 30, 2), settings(20, 120, 2))
    assert c.get(PATH, headers=other_owner).json() == settings()
    assert c.put(PATH, headers=manager, json=request(30, 40, 2)).json() == settings(30, 40, 3)
    with Session(c.app.state.engine) as db:
        audit = list(db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.tenant_id == UUID(owner["X-Tenant-ID"]),
            WorkspaceAudit.action == "appointment_queue_policy_updated",
        ).order_by(WorkspaceAudit.created_at)))
        assert [entry.detail for entry in audit] == [
            {"before": settings(), "after": effective},
            {"before": effective, "after": settings(30, 40, 3)},
        ]


def action(c: TestClient, owner: dict, booking_id: str, transition: str, version: int = 1):
    return c.patch(f"/api/v1/schedule/reception-bookings/{booking_id}", headers=owner,
                   json={"action": transition, "expected_version": version})


def test_default_and_custom_timing_do_not_penalize_business_delay(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    default_owner, default_ids = setup(c)
    custom_owner, custom_ids = setup(c)
    customer = login(c)
    later_customer = login(c)
    now = datetime.now(UTC)
    target = now + timedelta(hours=4)
    earlier = target - timedelta(hours=2)
    default_booking = book(c, customer, slot(c, default_owner, default_ids, target))
    earlier_booking = book(c, customer, slot(c, custom_owner, custom_ids, earlier))
    custom_booking = book(c, later_customer, slot(c, custom_owner, custom_ids, target))

    class Clock(datetime):
        at: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.at if tz is None else cls.at.astimezone(tz)

    Clock.at = now
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    assert c.put(PATH, headers=custom_owner, json=request(5, 30)).status_code == 200
    assert c.get("/api/v1/schedule/bookings", headers=later_customer).json()[0]["status"] == "confirmed"
    Clock.at = target + timedelta(minutes=4)
    assert action(c, custom_owner, custom_booking["id"], "no_show").json()["code"] == "INVALID_TRANSITION"
    Clock.at = target + timedelta(minutes=5)
    assert action(c, custom_owner, custom_booking["id"], "no_show").json()["code"] == "BUSINESS_DELAY"
    assert action(c, custom_owner, earlier_booking["id"], "check_in").status_code == 200
    assert action(c, custom_owner, earlier_booking["id"], "start", 2).status_code == 200
    assert action(c, custom_owner, earlier_booking["id"], "complete", 3).status_code == 200
    Clock.at = target + timedelta(minutes=9)
    assert action(c, default_owner, default_booking["id"], "no_show").json()["code"] == "INVALID_TRANSITION"
    Clock.at = target + timedelta(minutes=10)
    assert action(c, default_owner, default_booking["id"], "no_show").json()["status"] == "no_show"
    Clock.at = target + timedelta(minutes=34)
    assert action(c, custom_owner, custom_booking["id"], "no_show").json()["code"] == "BUSINESS_DELAY"
    Clock.at = target + timedelta(minutes=35)
    assert action(c, custom_owner, custom_booking["id"], "no_show").json()["status"] == "no_show"


@pytest.mark.parametrize("mode", ["hybrid", "appointment_only"])
def test_no_show_respects_exact_business_recovery_boundary_and_staff_decision(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, mode: str,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    reception = staff_session(c, owner, "receptionist")
    if mode == "appointment_only":
        changed = c.patch(
            "/api/v1/services/" + ids["service_id"] + "/mode",
            headers=owner,
            json={"mode": mode, "expected_version": 1},
        )
        assert changed.status_code == 200, changed.text
    assert c.put(PATH, headers=owner, json=request(5, 17)).status_code == 200

    prior_customer, waiting_customer = login(c), login(c)
    target = (datetime.now(UTC) + timedelta(hours=4)).replace(second=0, microsecond=0)
    prior = book(c, prior_customer, slot(c, owner, ids, target - timedelta(hours=2)))
    waiting = book(c, waiting_customer, slot(c, owner, ids, target))

    class Clock(datetime):
        at: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.at if tz is None else cls.at.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    Clock.at = target - timedelta(hours=2)
    assert action(c, reception, prior["id"], "check_in").status_code == 200
    assert action(c, reception, prior["id"], "start", 2).status_code == 200
    Clock.at = target + timedelta(minutes=20)
    still_serving = action(c, reception, waiting["id"], "no_show")
    assert (still_serving.status_code, still_serving.json()["code"]) == (409, "BUSINESS_DELAY")
    assert action(c, reception, prior["id"], "complete", 3).status_code == 200
    finished = c.get("/api/v1/schedule/bookings", headers=prior_customer).json()[0]
    assert finished["status"] == "completed"

    cutoff = Clock.at + timedelta(minutes=17)
    Clock.at = cutoff - timedelta(microseconds=1)
    too_soon = action(c, reception, waiting["id"], "no_show")
    assert (too_soon.status_code, too_soon.json()["code"]) == (409, "BUSINESS_DELAY")

    Clock.at = cutoff
    before = c.get("/api/v1/schedule/bookings", headers=waiting_customer).json()[0]
    assert (before["id"], before["status"], before["version"]) == (waiting["id"], "confirmed", 1)
    decision = action(c, reception, waiting["id"], "no_show")
    assert decision.status_code == 200, decision.text
    assert (decision.json()["status"], decision.json()["version"]) == ("no_show", 2)
    assert action(c, reception, waiting["id"], "no_show").status_code == 409
    assert c.get("/api/v1/schedule/bookings", headers=prior_customer).json() == [finished]


def test_delayed_provider_does_not_stop_other_attendee_in_parallel_group(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from test_booking_groups import GROUPS, dependent, items
    from test_customer_reschedule import key
    from test_slot_assignments import professional

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    desk = staff_session(c, owner, "receptionist")
    customer, previous_customer = login(c), login(c)
    other = ids | professional(c, owner, "Independent group provider")
    starting = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    previous = book(c, previous_customer, slot(c, owner, ids, starting - timedelta(hours=1)))
    first, second = [slot(c, owner, provider, starting) for provider in (ids, other)]
    attendee = dependent(c, customer)
    body = items(first, second)
    body["items"][1]["dependent_id"] = attendee["id"]
    booking = c.post(GROUPS, headers=key(customer), json=body)
    assert booking.status_code == 201, booking.text
    receipt = booking.json()
    delayed, on_time = receipt["items"]
    address = f"{GROUPS}/{receipt['id']}"
    assert c.put(PATH, headers=owner, json=request(5, 15)).status_code == 200

    class Clock(datetime):
        at: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.at if tz is None else cls.at.astimezone(tz)

    Clock.at = starting - timedelta(hours=1)
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    entered = action(c, desk, previous["id"], "check_in", previous["version"])
    assert entered.status_code == 200, entered.text
    prior = action(c, desk, previous["id"], "start", entered.json()["version"])
    assert prior.status_code == 200, prior.text

    Clock.at = starting + timedelta(minutes=5)
    blocked = action(c, desk, delayed["id"], "no_show", delayed["version"])
    assert blocked.status_code == 409 and blocked.json()["code"] == "BUSINESS_DELAY", blocked.text
    arrived = action(c, desk, on_time["id"], "check_in", on_time["version"])
    assert arrived.status_code == 200, arrived.text
    started = action(c, desk, on_time["id"], "start", arrived.json()["version"])
    assert started.status_code == 200 and started.json()["status"] == "serving", started.text

    def members() -> list[tuple[str, str, int]]:
        read = c.get(address, headers=customer)
        assert read.status_code == 200, read.text
        return [(row["id"], row["status"], row["version"]) for row in read.json()["items"]]

    assert members() == [(delayed["id"], "confirmed", delayed["version"]),
                         (on_time["id"], "serving", started.json()["version"])]
    Clock.at = starting + timedelta(minutes=8)
    finished = action(c, desk, previous["id"], "complete", prior.json()["version"])
    assert finished.status_code == 200 and finished.json()["status"] == "completed", finished.text
    cutoff = Clock.at + timedelta(minutes=15)
    Clock.at = cutoff - timedelta(microseconds=1)
    blocked = action(c, desk, delayed["id"], "no_show", delayed["version"])
    assert blocked.status_code == 409 and blocked.json()["code"] == "BUSINESS_DELAY", blocked.text
    assert members() == [(delayed["id"], "confirmed", delayed["version"]),
                         (on_time["id"], "serving", started.json()["version"])]
    Clock.at = cutoff
    missed = action(c, desk, delayed["id"], "no_show", delayed["version"])
    assert missed.status_code == 200, missed.text
    assert members() == [(delayed["id"], "no_show", missed.json()["version"]),
                         (on_time["id"], "serving", started.json()["version"])]
    completed = action(c, desk, on_time["id"], "complete", started.json()["version"])
    assert completed.status_code == 200, completed.text
    assert members() == [(delayed["id"], "no_show", missed.json()["version"]),
                         (on_time["id"], "completed", completed.json()["version"])]


def test_no_show_does_not_reassign_future_hold_or_following_confirmed_visit(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import appointment_offers
    from test_appointment_offers import OFFERS, _issue, _join
    from test_customer_reschedule import key

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = staff_session(c, owner, "receptionist")
    absent, confirmed, first, second = (login(c) for _ in range(4))
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    targets = [slot(c, owner, fields, start + timedelta(hours=i)) for i in range(3)]
    old = book(c, absent, targets[0])
    kept = book(c, confirmed, targets[2])
    for actor in (first, second):
        _join(c, actor, fields, start)

    class Clock(datetime):
        stamp = start

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    for module in (schedule_api, appointment_offers):
        monkeypatch.setattr(module, "datetime", Clock)
    issued = _issue(c, desk, targets[1])
    assert issued.status_code == 201, issued.text
    held = issued.json()
    bookings = "/api/v1/schedule/bookings"
    change = f"/api/v1/schedule/reception-bookings/{old['id']}"
    body = {"action": "no_show", "expected_version": old["version"]}
    grace = start + timedelta(minutes=10)
    Clock.stamp = grace - timedelta(microseconds=1)
    denied = c.patch(change, headers=desk, json=body)
    assert (denied.status_code, denied.json()["code"]) == (409, "INVALID_TRANSITION"), denied.text
    [still_confirmed] = c.get(bookings, headers=absent).json()
    assert (still_confirmed["id"], still_confirmed["version"], still_confirmed["status"]) == (
        old["id"], old["version"], "confirmed",
    )

    Clock.stamp = grace
    no_show = c.patch(change, headers=desk, json=body)
    assert no_show.status_code == 200 and no_show.json()["status"] == "no_show", no_show.text
    assert no_show.json()["token_number"] == old["token_number"]
    expired_slot = _issue(c, desk, targets[0])
    assert (expired_slot.status_code, expired_slot.json()["code"]) == (409, "SLOT_UNAVAILABLE"), expired_slot.text
    assert c.get(OFFERS, headers=first).json() == {"items": [held]}
    assert c.get(OFFERS, headers=second).json() == {"items": []}
    assert c.get(bookings, headers=first).json() == []
    accepted = c.post(f"{OFFERS}/{held['id']}/accept", headers=key(first), json={"expected_version": held["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == targets[1], accepted.text
    assert accepted.json()["token_number"] == kept["token_number"] + 1
    assert c.get(bookings, headers=confirmed).json() == [kept]
    assert c.get(bookings, headers=second).json() == []
    [past] = c.get(bookings, headers=absent).json()
    assert (past["id"], past["status"], past["slot"]["id"]) == (old["id"], "no_show", targets[0])
