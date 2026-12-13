"""Public finish cutoff ranks actual available forecasts in business-local time."""
from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import catalog_finish
from app.catalog_finish import finish_cutoffs
from test_appointment_recovery import _booking, _slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
PATH = "/api/v1/schedule/catalog"


def test_finish_cutoffs_are_business_local_and_reject_dst_ambiguities() -> None:
    assert finish_cutoffs(date(2026, 3, 8), "02:30", {"Asia/Kolkata", "America/New_York"}) == {
        "Asia/Kolkata": datetime(2026, 3, 7, 21, tzinfo=UTC),
    }
    assert finish_cutoffs(date(2026, 11, 1), "01:30", {"UTC", "America/New_York"}) == {
        "UTC": datetime(2026, 11, 1, 1, 30, tzinfo=UTC),
    }


def test_finish_filter_applies_upper_bound_before_grouping_and_limit(schedule_client: TestClient) -> None:
    c = schedule_client
    target = datetime.now(UTC).date() + timedelta(days=3)
    midnight = datetime.combine(target, time.min, UTC)
    locality = f"Finish fixture {uuid4().hex}"

    def nearby(tz: str) -> tuple[dict[str, str], dict[str, str]]:
        owner, fields = setup(c, timezone=tz)
        assert c.post("/api/v1/businesses/profile", headers=owner,
                      json={"locality": locality, "description": ""}).status_code == 200
        return owner, fields

    india, primary = nearby("Asia/Kolkata")
    uk, uk_fields = nearby("UTC")
    professional = c.post("/api/v1/schedule/professionals", headers=india,
                          json={"name": "Other specialist", "specialty": "Synthetic"})
    assert professional.status_code == 201, professional.text
    india_late = _slot(c, india, primary, midnight + timedelta(hours=8), buffer=90)
    india_match = _slot(c, india, primary | {"professional_id": professional.json()["id"]},
                       midnight + timedelta(hours=8, minutes=45), buffer=15)
    uk_match = _slot(c, uk, uk_fields, midnight + timedelta(hours=14, minutes=10), buffer=15)
    params = {"visit_day": target.isoformat(), "locality": locality, "service": "synthetic",
              "one_per_business": "true", "limit": 1}
    assert [row["id"] for row in c.get(PATH, params=params).json()] == [str(india_late)]
    filtered = c.get(PATH, params=params | {"finish_by": "15:00"})
    assert filtered.status_code == 200, filtered.text
    assert [row["id"] for row in filtered.json()] == [str(india_match)]
    assert datetime.fromisoformat(filtered.json()[0]["upper_finish"]) == midnight + timedelta(hours=9, minutes=30)
    assert [row["id"] for row in c.get(PATH, params=params | {
        "finish_by": "15:00", "limit": 2,
    }).json()] == [str(india_match), str(uk_match)]
    assert c.get(PATH, params=params | {"finish_by": "14:50"}).json() == []
    invalid = c.get(PATH, params={"finish_by": "15:00"})
    assert invalid.status_code == 422 and invalid.json()["code"] == "FINISH_DATE_REQUIRED"
    assert c.get(PATH, params=params | {"finish_by": "24:00"}).status_code == 422
    assert c.get(PATH, params=params | {"finish_by": "15:00+00:00"}).status_code == 422


def test_finish_limits_fail_explicitly_without_changing_normal_search(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    target = datetime.now(UTC).date() + timedelta(days=3)
    midnight = datetime.combine(target, time.min, UTC)
    original = _slot(c, owner, fields, midnight + timedelta(hours=8))
    _booking(c, login(c), original)
    for hour in (9, 10):
        _slot(c, owner, fields, midnight + timedelta(hours=hour))
    params = {"tenant_id": owner["X-Tenant-ID"], "visit_day": target.isoformat(), "limit": 1}
    assert c.get(PATH, params=params).status_code == 200
    with monkeypatch.context() as flags:
        flags.setattr(catalog_finish, "MAX_FINISH_CANDIDATES", 1)
        reply = c.get(PATH, params=params | {"finish_by": "15:00"})
        assert reply.status_code == 503 and reply.json()["code"] == "CATALOG_FINISH_LIMIT"
    monkeypatch.setattr(catalog_finish, "MAX_FINISH_PROVIDER_ROWS", 0)
    reply = c.get(PATH, params=params | {"finish_by": "15:00"})
    assert reply.status_code == 503 and reply.json()["code"] == "CATALOG_FINISH_LIMIT"
    assert c.get(PATH, params=params).status_code == 200


def test_buffer_exact_cutoff_matches_but_one_microsecond_late_does_not(
    schedule_client: TestClient,
) -> None:
    from zoneinfo import ZoneInfo

    from test_locations import _branch, _resource
    from test_slot_assignments import professional

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone=zone.key)
    customer = login(c)
    east, west = [_branch(c, owner, f"Synthetic {direction}") for direction in ("East", "West")]
    east_device, west_device = [
        _resource(c, owner, branch["id"], "Synthetic branch equipment") for branch in (east, west)
    ]
    alternate = ids | professional(c, owner, "West specialist")
    day = datetime.now(zone).date() + timedelta(days=3)
    deadline = datetime.combine(day, time(11), zone)
    exact_start = deadline - timedelta(minutes=40)
    exact = _slot(c, owner, ids | {"branch_id": east["id"], "resource_id": east_device["id"]},
                  exact_start, buffer=10)
    late = _slot(c, owner, alternate | {"branch_id": west["id"], "resource_id": west_device["id"]},
                 exact_start + timedelta(microseconds=1), buffer=10)
    params = {"tenant_id": owner["X-Tenant-ID"], "visit_day": day.isoformat()}
    normal = c.get(PATH, params=params)
    assert normal.status_code == 200, normal.text
    assert {row["id"]: datetime.fromisoformat(row["upper_finish"]) for row in normal.json()} == {
        str(exact): deadline, str(late): deadline + timedelta(microseconds=1),
    }

    def filtered(clock: str) -> list[str]:
        response = c.get(PATH, params=params | {"finish_by": clock})
        assert response.status_code == 200, response.text
        return [row["id"] for row in response.json()]

    assert filtered("10:59") == []
    assert filtered("11:00") == [str(exact)]
    assert filtered("11:01") == [str(exact), str(late)]
    bookings = "/api/v1/schedule/bookings"
    headers = customer | {"Idempotency-Key": uuid4().hex}
    accepted = c.post(bookings, headers=headers, json={"slot_id": str(exact), "deadline": deadline.isoformat()})
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["slot"]["id"] == str(exact)
    assert filtered("11:00") == []
    assert filtered("11:01") == [str(late)]
    other = login(c)
    risk = c.post(bookings, headers=other | {"Idempotency-Key": uuid4().hex}, json={
        "slot_id": str(late), "deadline": deadline.isoformat(),
    })
    assert risk.status_code == 409 and risk.json()["code"] == "DEADLINE_RISK", risk.text
    assert c.get(bookings, headers=other).json() == []
    assert c.get(bookings, headers=customer).json() == [accepted.json()]


def test_live_professional_delay_preserves_exact_finish_by_backup_choice(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import schedule_api
    from test_customer_reschedule import book, key
    from test_locations import _branch
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="Asia/Kolkata")
    existing, searching = login(c), login(c)
    east, west = [_branch(c, owner, name) for name in ("Synthetic east", "Synthetic west")]
    alternate = fields | professional(c, owner, "Independent western clinician")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=3, minute=30, second=0, microsecond=0)
    ending = start + timedelta(hours=1, minutes=45)  # 10:45 in Kolkata.
    earlier = book(c, existing, str(_slot(c, owner, fields | {"branch_id": east["id"]}, start)))
    east_slot = str(_slot(c, owner, fields | {"branch_id": east["id"]}, start + timedelta(hours=1), buffer=5))
    west_slot = str(_slot(c, owner, alternate | {"branch_id": west["id"]},
                         ending - timedelta(minutes=35), buffer=5))

    class Clock(datetime):
        stamp = start

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    root = "/api/v1/schedule"
    params = {"tenant_id": owner["X-Tenant-ID"], "visit_day": start.date().isoformat(), "finish_by": "10:45"}

    def matches() -> dict[str, dict]:
        response = c.get(PATH, params=params)
        assert response.status_code == 200, response.text
        return {row["id"]: row for row in response.json()}

    assert set(matches()) == {east_slot, west_slot}
    reception = f"{root}/reception-bookings/{earlier['id']}"
    current = earlier
    for action in ("check_in", "start"):
        updated = c.patch(reception, headers=owner, json={"action": action, "expected_version": current["version"]})
        assert updated.status_code == 200, updated.text
        current = updated.json()
    Clock.stamp += timedelta(minutes=20)
    extended = c.patch(reception, headers=owner, json={
        "action": "extend", "expected_version": current["version"], "remaining_min": 60,
    })
    assert extended.status_code == 200, extended.text
    only = matches()
    assert set(only) == {west_slot}
    assert datetime.fromisoformat(only[west_slot]["upper_finish"]) == ending
    bookings = root + "/bookings"
    assert c.get(bookings, headers=searching).json() == []
    selected = c.post(bookings, headers=key(searching), json={"slot_id": west_slot, "deadline": ending.isoformat()})
    assert selected.status_code == 201, selected.text
    assert selected.json()["slot"]["branch_name"] == west["name"]
    assert selected.json()["risk"] == "on_track"

    Clock.stamp = start + timedelta(minutes=45)
    done = c.patch(reception, headers=owner, json={
        "action": "complete", "expected_version": extended.json()["version"],
    })
    assert done.status_code == 200 and done.json()["status"] == "completed", done.text
    assert set(matches()) == {east_slot}
    assert c.get(bookings, headers=searching).json() == [selected.json()]
    [retained] = c.get(bookings, headers=existing).json()
    assert (retained["id"], retained["token_number"], retained["status"]) == (
        earlier["id"], earlier["token_number"], "completed",
    )
