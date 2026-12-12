"""Dependent self-booking receipt parity on disposable PostgreSQL."""
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from test_customer_reschedule import key, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def test_dependent_receipt_replay_preserves_owner_view_without_staff_or_outsider_leakage(
    schedule_client: TestClient,
) -> None:
    client = schedule_client
    staff, ids = setup(client, timezone="UTC")
    parent, unrelated = login(client), login(client)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=12, minute=0, second=0, microsecond=0)
    slot_id = slot(client, staff, ids, start)
    created = client.post("/api/v1/account/dependents", headers=parent, json={
        "name": "Receipt privacy fixture", "confirm_authority": True,
    })
    assert created.status_code == 201, created.text
    dependent = created.json()

    endpoint = "/api/v1/schedule/bookings"
    headers = key(parent)
    payload = {"slot_id": slot_id, "dependent_id": dependent["id"]}
    original = client.post(endpoint, headers=headers, json=payload)
    assert original.status_code == 201, original.text
    receipt = original.json()
    assert receipt["dependent"] == dependent
    assert receipt["slot"]["id"] == slot_id
    assert receipt["slot"]["tenant_id"] == staff["X-Tenant-ID"]
    assert receipt["status"] == "confirmed"
    assert receipt["source"] == "self"
    assert receipt["version"] == 1
    assert receipt["token_number"] > 0

    replay = client.post(endpoint, headers=headers, json=payload)
    assert replay.status_code == 201, replay.text
    assert replay.json() == receipt

    owner_history = client.get(endpoint, headers=parent)
    assert owner_history.status_code == 200, owner_history.text
    assert owner_history.json() == [receipt]

    # A real staff-board row must be present under the same booking ID, without
    # either dependent identifier or display name anywhere in the response.
    board = client.get("/api/v1/schedule/queue", headers=staff, params={"day": "date", "date": start.date().isoformat()})
    assert board.status_code == 200, board.text
    assert len(board.json()) == 1
    staff_receipt = board.json()[0]
    assert staff_receipt["id"] == receipt["id"]
    assert staff_receipt["token_number"] == receipt["token_number"]
    assert "dependent" not in staff_receipt
    assert dependent["id"] not in board.text
    assert dependent["name"] not in board.text

    outsider_history = client.get(endpoint, headers=unrelated)
    assert outsider_history.status_code == 200, outsider_history.text
    assert outsider_history.json() == []
    denied_board = client.get("/api/v1/schedule/queue", headers=unrelated | {"X-Tenant-ID": staff["X-Tenant-ID"]})
    assert denied_board.status_code == 404, denied_board.text
    assert denied_board.json()["code"] == "RESOURCE_NOT_FOUND"
    assert dependent["id"] not in denied_board.text
    assert dependent["name"] not in denied_board.text
