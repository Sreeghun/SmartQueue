"""Cover kiosk handoff when reception closes one service lane."""
from uuid import uuid4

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
