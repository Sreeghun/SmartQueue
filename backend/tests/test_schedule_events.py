from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from test_schedule_api import schedule_client as booking_fixture, setup

schedule_client = booking_fixture

EVENTS = "/api/v1/schedule/events"


def create_booking(client: TestClient, owner: dict[str, str], ids: dict[str, str],
                   starts_at: datetime | None = None) -> str:
    slot = client.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": (starts_at or datetime.now(UTC) + timedelta(days=1)).isoformat(),
    })
    assert slot.status_code == 201, slot.text
    booking = client.post(
        "/api/v1/schedule/reception-bookings",
        headers=owner | {"Idempotency-Key": uuid4().hex},
        json={"slot_id": slot.json()["id"]},
    )
    assert booking.status_code == 201, booking.text
    return str(booking.json()["id"])


def test_event_replay_scope_and_projection(schedule_client: TestClient) -> None:
    client = schedule_client
    owner, ids = setup(client)
    other_owner, other_ids = setup(client)
    before = client.get(EVENTS, headers=owner).json()
    assert before["events"] == []
    booking_id = create_booking(client, owner, ids)
    create_booking(client, other_owner, other_ids)
    page = client.get(EVENTS, headers=owner, params={"cursor": before["cursor"]}).json()
    assert len(page["events"]) == 1
    event = page["events"][0]
    assert set(event) == {"event_id", "booking_id", "action", "version", "occurred_at"}
    assert event["booking_id"] == booking_id and event["action"] == "book"
    assert event["version"] == 1 and event["occurred_at"].endswith("Z")
    assert client.get(EVENTS, headers=owner, params={"cursor": page["cursor"]}).json()["events"] == []
    assert client.get(EVENTS, headers=other_owner, params={"cursor": page["cursor"]}).status_code == 422
    assert client.get(EVENTS, headers=other_owner | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404


def test_queue_future_windows_use_business_midnight(schedule_client: TestClient) -> None:
    client = schedule_client
    owner, ids = setup(client)
    zone = ZoneInfo("Asia/Kolkata")
    local = datetime.now(zone)
    tomorrow = (local + timedelta(days=1)).replace(hour=0, minute=15, second=0, microsecond=0)
    tomorrow_id = create_booking(client, owner, ids, tomorrow)
    following_id = create_booking(client, owner, ids, tomorrow + timedelta(days=1))
    queue = "/api/v1/schedule/queue"
    assert client.get(queue, headers=owner).json() == []
    assert [row["id"] for row in client.get(queue, headers=owner, params={"day": "tomorrow"}).json()] == [
        tomorrow_id,
    ]
    assert [row["id"] for row in client.get(queue, headers=owner, params={"day": "upcoming"}).json()] == [
        tomorrow_id, following_id,
    ]
    assert [row["id"] for row in client.get(queue, headers=owner, params={
        "day": "date", "date": (tomorrow + timedelta(days=1)).date().isoformat(),
    }).json()] == [following_id]
    assert client.get(queue, headers=owner, params={"day": "date"}).status_code == 422


def test_socket_origin_reconnect_and_session_revocation(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = schedule_client
    owner, ids = setup(client)
    monkeypatch.setenv("SMARTQUEUE_WEB_ORIGINS", "https://winterfell.example")
    with pytest.raises(WebSocketDisconnect) as denied:
        with client.websocket_connect(f"{EVENTS}/ws", headers={"Origin": "https://other.example"}):
            pass
    assert denied.value.code == 1008
    booking_id = create_booking(client, owner, ids)
    subscribe = {
        "type": "subscribe",
        "access_token": owner["Authorization"].removeprefix("Bearer "),
        "tenant_id": owner["X-Tenant-ID"],
    }
    with client.websocket_connect(f"{EVENTS}/ws", headers={"Origin": "https://winterfell.example"}) as socket:
        socket.send_json(subscribe)
        first = socket.receive_json()
        assert first["events"][0]["booking_id"] == booking_id
    with client.websocket_connect(f"{EVENTS}/ws") as socket:
        socket.send_json(subscribe | {"cursor": first["cursor"]})
        updated = client.patch(f"/api/v1/schedule/reception-bookings/{booking_id}", headers=owner, json={
            "action": "cancel", "expected_version": 1,
        })
        assert updated.status_code == 200, updated.text
        resumed = socket.receive_json()
        assert [event["action"] for event in resumed["events"]] == ["cancel"]
        assert client.post("/api/v1/auth/logout", headers=owner).status_code == 200
        with pytest.raises(WebSocketDisconnect) as revoked:
            socket.receive_json()
        assert revoked.value.code == 1008


def test_queue_board_batches_multi_booking_page(schedule_client: TestClient) -> None:
    from sqlalchemy import event

    client = schedule_client
    owner, ids = setup(client)
    zone = ZoneInfo("Asia/Kolkata")
    first = (datetime.now(zone) + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)
    expected = [create_booking(client, owner, ids, first + timedelta(hours=i)) for i in range(8)]
    engine = client.app.state.engine
    statements: list[str] = []

    def capture(_conn: object, _cursor: object, statement: str, *_args: object) -> None:
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        response = client.get("/api/v1/schedule/queue", headers=owner, params={"day": "tomorrow"})
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert response.status_code == 200, response.text
    rows = response.json()
    assert [row["id"] for row in rows] == expected
    assert all(row["ahead"] is None and "dependent" not in row for row in rows)
    assert all(not row["slot"]["available"] for row in rows)
    assert sum(statement.lstrip().upper().startswith("SELECT") for statement in statements) <= 13
