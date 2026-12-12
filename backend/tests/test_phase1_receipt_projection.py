"""PostgreSQL parity for new vs replayed customer booking receipts."""
import os
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from app import schedule_api
from test_customer_reschedule import key, slot
from test_schedule_api import login, schedule_client, setup  # noqa: F401

BOOKINGS = "/api/v1/schedule/bookings"
RECEPTION_BOOKINGS = "/api/v1/schedule/reception-bookings"


def test_new_customer_receipt_matches_replay_with_a_serving_overrun(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch,
) -> None:
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Requires migrated disposable loopback PostgreSQL.")
    db = make_url(url)
    if (db.drivername, db.host, db.database) != ("postgresql+psycopg", "127.0.0.1", "smartqueue_test"):
        pytest.fail("Refusing a database outside loopback smartqueue_test.")
    c: TestClient = request.getfixturevalue("schedule_client")
    owner, ids = setup(c, timezone="UTC")
    earlier_customer, customer = login(c), login(c)
    profile = c.post("/api/v1/account/dependents", headers=customer,
                     json={"name": "Synthetic dependent", "confirm_authority": True})
    assert profile.status_code == 201, profile.text

    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)

    def at(minutes: int) -> datetime:
        return start + timedelta(minutes=minutes)

    class Clock(datetime):
        stamp = at(-60)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    preceding_slot = slot(c, owner, ids, start)
    candidate = c.post("/api/v1/schedule/slots", headers=owner,
                       json=ids | {"starts_at": at(60).isoformat(), "published": True, "buffer_min": 5})
    assert candidate.status_code == 201, candidate.text
    candidate_slot = candidate.json()

    first_headers = key(earlier_customer)
    first = c.post(BOOKINGS, headers=first_headers, json={"slot_id": preceding_slot})
    assert first.status_code == 201, first.text
    original = first.json()
    first_replay = c.post(BOOKINGS, headers=first_headers, json={"slot_id": preceding_slot})
    assert first_replay.status_code == 201 and first_replay.json() == original

    action = f"{RECEPTION_BOOKINGS}/{original['id']}"
    Clock.stamp = at(0)
    checked = c.patch(action, headers=owner, json={"action": "check_in", "expected_version": original["version"]})
    assert checked.status_code == 200 and checked.json()["status"] == "checked_in", checked.text
    active = c.patch(action, headers=owner, json={"action": "start", "expected_version": checked.json()["version"]})
    assert active.status_code == 200 and active.json()["status"] == "serving", active.text
    Clock.stamp = at(20)
    extended = c.patch(action, headers=owner, json={
        "action": "extend", "expected_version": active.json()["version"], "remaining_min": 50,
    })
    assert extended.status_code == 200 and extended.json()["status"] == "serving", extended.text

    headers = key(customer)
    body = {"slot_id": candidate_slot["id"], "dependent_id": profile.json()["id"], "deadline": at(96).isoformat()}
    refused = c.post(BOOKINGS, headers=headers, json=body | {"accept_risk": False})
    assert refused.status_code == 409 and refused.json()["code"] == "DEADLINE_RISK", refused.text
    assert c.get(BOOKINGS, headers=customer).json() == []
    request_body = body | {"accept_risk": True}
    created = c.post(BOOKINGS, headers=headers, json=request_body)
    assert created.status_code == 201, created.text
    receipt = created.json()
    assert UUID(receipt["id"]) != UUID(original["id"])
    assert receipt["token_number"] == original["token_number"] + 1
    assert receipt["status"] == "confirmed" and receipt["source"] == "self" and receipt["version"] == 1
    assert receipt["ahead"] is None and "call_held" not in receipt
    assert receipt["dependent"] == profile.json()
    assert datetime.fromisoformat(receipt["deadline"]) == at(96)
    assert receipt["risk"] == "at_risk"
    customer_slot = receipt["slot"]
    assert customer_slot["id"] == candidate_slot["id"] and customer_slot["tenant_id"] == owner["X-Tenant-ID"]
    assert customer_slot["published"] and not customer_slot["available"]
    assert datetime.fromisoformat(customer_slot["starts_at"]) == at(60)
    for field, minute in [("estimated_start", 70), ("estimated_finish", 100), ("upper_finish", 105)]:
        assert datetime.fromisoformat(customer_slot[field]) == at(minute)

    replay = c.post(BOOKINGS, headers=headers, json=request_body)
    assert replay.status_code == 201 and replay.json() == receipt
    assert c.get(BOOKINGS, headers=customer).json() == [receipt]

    Clock.stamp = at(45)
    done = c.patch(action, headers=owner, json={"action": "complete", "expected_version": extended.json()["version"]})
    assert done.status_code == 200 and done.json()["status"] == "completed", done.text
    later_replay = c.post(BOOKINGS, headers=headers, json=request_body)
    assert later_replay.status_code == 201, later_replay.text
    updated = later_replay.json()
    assert (updated["id"], updated["token_number"], updated["version"]) == (
        receipt["id"], receipt["token_number"], receipt["version"],
    )
    assert updated["risk"] == "on_track"
    for field, minute in [("estimated_start", 60), ("estimated_finish", 90), ("upper_finish", 95)]:
        assert datetime.fromisoformat(updated["slot"][field]) == at(minute)
    assert c.get(BOOKINGS, headers=customer).json() == [updated]
