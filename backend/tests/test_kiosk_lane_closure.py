"""Cover kiosk handoff when reception closes one service lane."""
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from test_schedule_api import schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_kiosk_ticket_must_be_resolved_before_closing_only_its_lane(schedule_client: TestClient) -> None:
    client = schedule_client
    owner, ids = setup(client)
    second_service = client.post("/api/v1/services", headers=owner, json={
        "name": "Second reception lane", "duration_min": 30, "capacity": 1,
    })
    assert second_service.status_code == 201, second_service.text

    def open_kiosk(service_id: str) -> tuple[str, dict[str, str], dict[str, str]]:
        lane = client.post("/api/v1/queue/sessions", headers=owner, json={"service_id": service_id})
        assert lane.status_code == 201, lane.text
        path = f"/api/v1/queue/sessions/{lane.json()['id']}"
        grant = client.post(path + "/kiosk", headers=owner)
        assert grant.status_code == 200, grant.text
        auth = {"Authorization": "Kiosk " + grant.json()["kiosk_key"], "Idempotency-Key": str(uuid4())}
        issued = client.post("/api/v1/kiosk/check-in", headers=auth, json={})
        assert issued.status_code == 201, issued.text
        return path, auth, issued.json()

    first_path, first_auth, first = open_kiosk(ids["service_id"])
    second_path, second_auth, second = open_kiosk(second_service.json()["id"])
    close = {"action": "close", "expected_version": 1}
    denied = client.patch(first_path, headers=owner, json=close)
    assert denied.status_code == 409, denied.text
    assert denied.json()["code"] == "QUEUE_HAS_WAITING_TOKENS"
    assert client.get("/api/v1/kiosk", headers=first_auth).json() == {"accepting_walk_ins": True}

    waiting = client.get(first_path + "/tokens", headers=owner)
    assert waiting.status_code == 200, waiting.text
    token, = waiting.json()
    assert token["token_number"] == first["token_number"]
    cancelled = client.patch(f"{first_path}/tokens/{token['id']}/cancel", headers=owner,
                             json={"expected_version": token["version"]})
    assert cancelled.status_code == 200, cancelled.text
    first_ticket = {"Authorization": "Ticket " + first["reference"]}
    assert client.get("/api/v1/ticket-status", headers=first_ticket).json()["status"] == "cancelled"

    closed = client.patch(first_path, headers=owner, json=close)
    assert closed.status_code == 200, closed.text
    assert closed.json()["status"] == "closed"
    assert client.get(first_path + "/kiosk", headers=owner).json() == {"enabled": False, "expires_at": None}
    assert client.get("/api/v1/kiosk", headers=first_auth).status_code == 404
    assert client.post("/api/v1/kiosk/check-in", headers=first_auth, json={}).status_code == 404
    assert client.get("/api/v1/ticket-status", headers=first_ticket).status_code == 404

    assert client.get("/api/v1/kiosk", headers=second_auth).json() == {"accepting_walk_ins": True}
    replay = client.post("/api/v1/kiosk/check-in", headers=second_auth, json={})
    assert replay.status_code == 201, replay.text
    assert replay.json() == second
    second_ticket = {"Authorization": "Ticket " + second["reference"]}
    assert client.get("/api/v1/ticket-status", headers=second_ticket).json() == {
        "token_number": second["token_number"], "business_date": second["business_date"], "status": "waiting",
    }
    assert len(client.get(second_path + "/tokens", headers=owner).json()) == 1


def test_kiosk_device_replacement_keeps_existing_ticket_and_manual_queue_open(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from datetime import UTC, datetime, timedelta

    from app import kiosk_api

    from test_schedule_api import login

    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    queue = "/api/v1/queue"
    schedule = "/api/v1/schedule"

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": str(uuid4())}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    lane = create(queue + "/sessions", {"service_id": ids["service_id"]})
    path = f"{queue}/sessions/{lane['id']}"
    kiosk = path + "/kiosk"

    def kiosk_start() -> dict:
        response = c.post(kiosk, headers=owner)
        assert response.status_code == 200, response.text
        return {"Authorization": "Kiosk " + response.json()["kiosk_key"]}

    def status(receipt: dict) -> dict:
        response = c.get("/api/v1/ticket-status", headers={"Authorization": "Ticket " + receipt["reference"]})
        assert response.status_code == 200, response.text
        return response.json()

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = now
    monkeypatch.setattr(kiosk_api, "datetime", Clock)
    first = create("/api/v1/kiosk/check-in", {}, kiosk_start())
    counter = create(queue + "/counters", {"name": "Synthetic reception desk", "service_id": ids["service_id"]})
    staff = c.get(queue + "/counter-staff", headers=owner).json()
    owner_id = next(person["user_id"] for person in staff if person["role"] == "owner")
    assigned = c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                     json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    reserve = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(), "allocation": "walk_in", "buffer_min": 0,
    })
    visit = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=60)).isoformat(), "published": True, "buffer_min": 0,
    })
    appointment = create(schedule + "/bookings", {"slot_id": visit["id"]}, customer)
    stopped = c.delete(kiosk, headers=owner)
    assert stopped.status_code == 200 and stopped.json()["enabled"] is False, stopped.text
    assert status(first) == {
        "token_number": first["token_number"], "business_date": first["business_date"], "status": "waiting",
    }
    manual = create(path + "/tokens", {})
    new_device = kiosk_start()
    still_cooling = c.post("/api/v1/kiosk/check-in", headers=new_device | {"Idempotency-Key": str(uuid4())}, json={})
    assert still_cooling.status_code == 429 and still_cooling.json()["code"] == "KIOSK_COOLDOWN", still_cooling.text
    Clock.stamp += timedelta(seconds=kiosk_api.COOLDOWN_SECONDS)
    last = create("/api/v1/kiosk/check-in", {}, new_device)
    assert first["token_number"] < manual["token_number"] < last["token_number"]
    initial = c.get(path + "/tokens", headers=owner).json()
    assert [row["token_number"] for row in initial] == [
        first["token_number"], manual["token_number"], last["token_number"],
    ]
    assert last["reference"] != first["reference"]
    assert status(first)["status"] == status(last)["status"] == "waiting"

    called = create(path + "/call-next", {
        "counter_id": counter["id"], "slot_id": reserve["id"],
        "expected_token_id": initial[0]["id"], "expected_version": initial[0]["version"],
    })
    assert called["token_number"] == first["token_number"]
    assert status(first)["status"] == "called" and status(last)["status"] == "waiting"
    assert c.get(path + "/tokens", headers=owner).json() == initial[1:]
    assert c.get(schedule + "/bookings", headers=customer).json() == [appointment]


def test_kiosk_pause_preserves_ticket_and_resumes_behind_manual_intake(schedule_client: TestClient, monkeypatch) -> None:
    from datetime import UTC, datetime, timedelta

    from app import kiosk_api

    c = schedule_client
    owner, fields = setup(c, timezone="Pacific/Honolulu")
    service = c.post("/api/v1/services", headers=owner, json={
        "name": "Independent intake lane", "duration_min": 30, "capacity": 1,
    })
    assert service.status_code == 201, service.text
    sessions = "/api/v1/queue/sessions"
    kiosk = "/api/v1/kiosk"
    check_in = kiosk + "/check-in"

    class Clock(datetime):
        stamp = datetime.now(UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(kiosk_api, "datetime", Clock)

    def open_lane(service_id: str) -> tuple[str, dict, dict]:
        opened = c.post(sessions, headers=owner, json={"service_id": service_id})
        assert opened.status_code == 201, opened.text
        path = f"{sessions}/{opened.json()['id']}"
        enabled = c.post(path + "/kiosk", headers=owner)
        assert enabled.status_code == 200, enabled.text
        return path, opened.json(), {"Authorization": "Kiosk " + enabled.json()["kiosk_key"]}

    first_path, first_lane, first_device = open_lane(fields["service_id"])
    second_path, _, second_device = open_lane(service.json()["id"])

    def issued(device: dict) -> tuple[dict, dict]:
        headers = device | {"Idempotency-Key": str(uuid4())}
        response = c.post(check_in, headers=headers, json={})
        assert response.status_code == 201, response.text
        return headers, response.json()

    def wait_numbers(path: str) -> list[int]:
        response = c.get(path + "/tokens", headers=owner)
        assert response.status_code == 200, response.text
        return [row["token_number"] for row in response.json()]

    prior_headers, prior = issued(first_device)
    paused = c.patch(first_path, headers=owner, json={"action": "pause", "expected_version": first_lane["version"]})
    assert paused.status_code == 200 and paused.json()["status"] == "paused", paused.text
    assert c.get(kiosk, headers=first_device).json() == {"accepting_walk_ins": False}
    pending = first_device | {"Idempotency-Key": str(uuid4())}
    denied = c.post(check_in, headers=pending, json={})
    assert (denied.status_code, denied.json()["code"]) == (409, "KIOSK_PAUSED"), denied.text
    assert c.post(check_in, headers=prior_headers, json={}).json() == prior
    neighbor_headers, neighbor = issued(second_device)
    manual = c.post(first_path + "/tokens", headers=owner | {"Idempotency-Key": uuid4().hex}, json={})
    assert manual.status_code == 201, manual.text
    assert wait_numbers(first_path) == [prior["token_number"], manual.json()["token_number"]]

    Clock.stamp += timedelta(seconds=5)
    resumed = c.patch(first_path, headers=owner, json={"action": "resume", "expected_version": paused.json()["version"]})
    assert resumed.status_code == 200 and resumed.json()["status"] == "open", resumed.text
    assert c.get(kiosk, headers=first_device).json() == {"accepting_walk_ins": True}
    assert wait_numbers(first_path) == [prior["token_number"], manual.json()["token_number"]]
    new = c.post(check_in, headers=pending, json={})
    assert new.status_code == 201, new.text
    assert new.json()["token_number"] == manual.json()["token_number"] + 1
    assert c.post(check_in, headers=pending, json={}).json() == new.json()
    assert wait_numbers(first_path) == [prior["token_number"], manual.json()["token_number"], new.json()["token_number"]]
    assert wait_numbers(second_path) == [neighbor["token_number"]]
    assert c.post(check_in, headers=neighbor_headers, json={}).json() == neighbor
    status = c.get("/api/v1/ticket-status", headers={"Authorization": "Ticket " + prior["reference"]})
    assert status.status_code == 200 and status.json()["status"] == "waiting", status.text
