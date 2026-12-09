"""Queue aging must not report issuance age as post-rejoin waiting time."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import LiveQueueSession, LiveQueueToken
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_queue_aging_is_scoped_read_only_and_honest_after_rejoin(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    foreign, _ = setup(c)
    reception = _member(c, owner, "receptionist")
    counter = _member(c, owner, "counter_staff")
    root = "/api/v1/queue/sessions"
    lane = c.post(root, headers=owner, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201, lane.text
    url = f"{root}/{lane.json()['id']}"
    metrics = url + "/fairness"
    assert c.get(metrics, headers=foreign).status_code == 404
    assert c.get(metrics, headers=counter).status_code == 403
    zero = c.get(metrics, headers=reception)
    assert zero.status_code == 200 and zero.json()["waiting_count"] == 0
    assert "no-store" in zero.headers["Cache-Control"]
    assert zero.json()["dispatch_guidance"]["state"] == "no_waiting"
    tokens = [c.post(url + "/tokens", headers=owner | {"Idempotency-Key": uuid4().hex}) for _ in range(2)]
    assert all(row.status_code == 201 for row in tokens)
    first, second = [row.json() for row in tokens]
    ids_in_order = [first["id"], second["id"]]
    now = datetime.now(UTC)
    with Session(c.app.state.engine) as db, db.begin():
        a = db.get(LiveQueueToken, UUID(first["id"]))
        b = db.get(LiveQueueToken, UUID(second["id"]))
        assert a is not None and b is not None
        a.created_at = now - timedelta(minutes=22, seconds=15)
        b.created_at = now - timedelta(minutes=8, seconds=15)
    body = c.get(metrics, headers=reception).json()
    assert body["status"] == "open"
    assert body["business_date"] == lane.json()["business_date"]
    assert body["oldest_issued_minutes"] == 22
    assert body["fifo_head_wait_minutes"] == 22
    assert body["fifo_head_rejoined"] is False
    assert set(body) == {"business_date", "status", "as_of", "waiting_count", "oldest_issued_minutes",
                         "fifo_head_wait_minutes", "fifo_head_rejoined", "next_is_priority", "dispatch_guidance"}
    assert body["dispatch_guidance"] == {"state": "no_free_staffed_counter", "earliest_reserve_at": None}
    assert [row["id"] for row in c.get(url + "/tokens", headers=owner).json()] == ids_in_order
    with Session(c.app.state.engine) as db, db.begin():
        a = db.get(LiveQueueToken, UUID(first["id"]))
        assert a is not None
        a.queue_order = second["token_number"] + 1
    body = c.get(metrics, headers=reception).json()
    assert body["oldest_issued_minutes"] == 22 and body["fifo_head_wait_minutes"] == 8
    assert [row["id"] for row in c.get(url + "/tokens", headers=owner).json()] == list(reversed(ids_in_order))
    cancelled = c.patch(url + f"/tokens/{second['id']}/cancel", headers=owner, json={"expected_version": 1})
    assert cancelled.status_code == 200, cancelled.text
    paused = c.patch(url, headers=owner, json={"action": "pause", "expected_version": 1})
    assert paused.status_code == 200, paused.text
    body = c.get(metrics, headers=reception).json()
    assert body["status"] == "paused" and body["waiting_count"] == 1
    assert body["dispatch_guidance"]["state"] == "queue_not_open"
    assert body["fifo_head_wait_minutes"] is None and body["fifo_head_rejoined"] is True
    with Session(c.app.state.engine) as db, db.begin():
        session = db.get(LiveQueueSession, UUID(lane.json()["id"]))
        assert session is not None
        session.business_date -= timedelta(days=1)
    assert c.get(metrics, headers=reception).status_code == 409