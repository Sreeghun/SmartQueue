"""Counter dispatch uses PostgreSQL serialization and protected scheduling capacity."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import schedule_api

from test_schedule_api import login, setup
from test_schedule_api import schedule_client as schedule_client


def test_dispatch_is_assigned_fifo_idempotent_and_reserve_only(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,  # noqa: F811
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    timezone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=timezone)
    other, _ = setup(c)
    people = c.get("/api/v1/queue/counter-staff", headers=owner)
    assert people.status_code == 200, people.text
    owner_id = next(row["user_id"] for row in people.json() if row["role"] == "owner")

    def create(path: str, data: dict[str, object]) -> dict:
        response = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=data)
        assert response.status_code == 201, response.text
        return response.json()

    base = "/api/v1/queue"
    counters = [create(base + "/counters", {"name": f"Station {i}", "service_id": ids["service_id"]})["id"]
                for i in range(2)]
    lane = create(base + "/sessions", {"service_id": ids["service_id"]})
    lane_path = f"{base}/sessions/{lane['id']}"
    call = lane_path + "/call-next"
    tokens = [create(lane_path + "/tokens", {}) for _ in range(2)]
    slots = [create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20 + i * 40)).isoformat(),
        "buffer_min": 0,
        "allocation": allocation,
        "published": allocation == "appointment",
    })["id"] for i, allocation in enumerate(("walk_in", "appointment", "walk_in"))]
    body = {"counter_id": counters[0], "slot_id": slots[0], "expected_token_id": tokens[0]["id"],
            "expected_version": tokens[0]["version"]}
    h = owner | {"Idempotency-Key": uuid4().hex}
    assert c.post(call, headers=other | {"Idempotency-Key": uuid4().hex}, json=body).status_code == 404
    assert c.post(call, headers=h, json=body).status_code == 403
    options_path = lane_path + "/dispatch-options"
    assert c.get(options_path, headers=other).status_code == 404
    assert c.get(options_path, headers=owner).json()["counters"] == []
    for station in counters:
        response = c.put(f"{base}/counters/{station}/assignments/{owner_id}", headers=owner, json={"assigned": True})
        assert response.status_code == 200, response.text
    options = c.get(options_path, headers=owner)
    assert options.status_code == 200, options.text
    assert {item["id"] for item in options.json()["counters"]} == set(counters)
    assert [item["id"] for item in options.json()["slots"]] == [slots[0], slots[2]]
    assert c.post(call, headers=h, json=body | {"expected_token_id": tokens[1]["id"]}).status_code == 409
    assert c.post(call, headers=h, json=body | {"slot_id": slots[1]}).status_code == 409
    customer = login(c) | {"Idempotency-Key": uuid4().hex}
    reservation = c.post("/api/v1/schedule/bookings", headers=customer, json={"slot_id": slots[1]})
    assert reservation.status_code == 201, reservation.text
    pause = c.patch(lane_path, headers=owner, json={"action": "pause", "expected_version": 1})
    assert pause.status_code == 200, pause.text
    assert c.post(call, headers=h, json=body).status_code == 409
    resume = c.patch(lane_path, headers=owner, json={"action": "resume", "expected_version": 2})
    assert resume.status_code == 200, resume.text

    def attempt(index: int) -> tuple[int, dict]:
        r = c.post(call, headers=owner | {"Idempotency-Key": f"{h['Idempotency-Key']}:{index}"},
                   json=body | {"counter_id": counters[index]})
        return r.status_code, r.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))
    assert sorted(r[0] for r in results) == [201, 409], results
    winner = next(i for i, r in enumerate(results) if r[0] == 201)
    booking = results[winner][1]
    winning_body = body | {"counter_id": counters[winner]}
    winning_h = owner | {"Idempotency-Key": f"{h['Idempotency-Key']}:{winner}"}
    assert booking["counter_id"] == counters[winner] and booking["token_number"] == tokens[0]["token_number"]
    assert c.post(call, headers=winning_h, json=winning_body).json() == booking
    assert c.post(call, headers=winning_h, json=winning_body | {"slot_id": slots[2]}).status_code == 409
    next_body = winning_body | {"expected_token_id": tokens[1]["id"], "slot_id": slots[2]}
    assert c.post(call, headers=h, json=next_body).status_code == 409
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 3}).status_code == 409
    booking_path = f"/api/v1/schedule/reception-bookings/{booking['id']}"
    assert c.patch(booking_path, headers=owner, json={"action": "start", "expected_version": 1}).status_code == 409
    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    with monkeypatch.context() as scoped:
        Clock.stamp = now + timedelta(minutes=35)
        scoped.setattr(schedule_api, "datetime", Clock)
        late = c.patch(booking_path, headers=owner, json={"action": "start", "expected_version": 1})
        assert late.status_code == 409 and "PROTECTED_APPOINTMENT" in late.text
        Clock.stamp = now + timedelta(minutes=21)
        started = c.patch(booking_path, headers=owner, json={"action": "start", "expected_version": 1})
        assert started.status_code == 200 and started.json()["status"] == "serving", started.text
        extension = c.patch(booking_path, headers=owner,
                            json={"action": "extend", "expected_version": 2, "remaining_min": 45})
        assert extension.status_code == 409 and "PROTECTED_APPOINTMENT" in extension.text
        Clock.stamp = now + timedelta(minutes=50)
        result = c.patch(booking_path, headers=owner, json={"action": "complete", "expected_version": 2})
        assert result.status_code == 200 and result.json()["status"] == "completed", result.text
    second = c.post(call, headers=h, json=next_body)
    assert second.status_code == 201, second.text
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 3}).status_code == 409
    assert c.patch(f"/api/v1/schedule/reception-bookings/{second.json()['id']}", headers=owner,
                   json={"action": "cancel", "expected_version": 1}).status_code == 200
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 3}).status_code == 200
    saved = c.get("/api/v1/schedule/bookings", headers=customer).json()
    assert [b["id"] for b in saved] == [reservation.json()["id"]] and saved[0]["status"] == "confirmed"
