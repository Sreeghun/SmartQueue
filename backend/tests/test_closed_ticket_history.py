"""Exercise redacted same-day staff ticket history on PostgreSQL."""
from datetime import UTC, datetime, time, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app import live_queue_api
from app.main import app
from app.models import AccessSession, LiveQueueSession, LiveQueueToken, Membership

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_closed_tickets_are_private_scoped_and_read_only(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone=zone.key)
    foreign, _ = setup(c)
    customer = login(c)
    queue = c.post("/api/v1/queue/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert queue.status_code == 201, queue.text
    lane_id = UUID(queue.json()["id"])
    path = f"/api/v1/queue/sessions/{lane_id}"
    history = path + "/closed-tickets"
    tenant = UUID(owner["X-Tenant-ID"])
    owner_session_id = UUID(c.get("/api/v1/auth/sessions", headers=owner).json()[0]["session_id"])

    day = datetime.now(zone).date()
    now = datetime.combine(day, time(12), zone).astimezone(UTC)
    midnight = datetime.combine(day, time.min, zone)

    class FixedTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz)

    monkeypatch.setattr(live_queue_api, "datetime", FixedTime)

    def insert_token(db: Session, lane: UUID, number: int, outcome: str, *, when: datetime | None = None) -> UUID:
        row_id = uuid4()
        db.add(LiveQueueToken(id=row_id, tenant_id=tenant, session_id=lane, issued_by=actor,
                              token_number=number, queue_order=number, status=outcome,
                              cancelled_at=when, idempotency_key=uuid4().hex,
                              skipped_at=now if outcome == "skipped" else None))
        return row_id

    def add_staff(role: str) -> dict[str, str]:
        auth = login(c)
        session_id = UUID(c.get("/api/v1/auth/sessions", headers=auth).json()[0]["session_id"])
        with Session(app.state.engine) as db:
            identity = db.get(AccessSession, session_id)
            assert identity is not None
            db.add(Membership(tenant_id=tenant, user_id=identity.user_id, role=role))
            db.commit()
        return auth | {"X-Tenant-ID": str(tenant)}

    receptionist, manager, counter = (add_staff(role) for role in ("receptionist", "manager", "counter_staff"))
    assert c.get(history).status_code == 401
    assert c.get(history, headers=customer | {"X-Tenant-ID": str(tenant)}).status_code == 404
    assert c.get(history, headers=foreign).status_code == 404
    assert c.get(history, headers=counter).status_code == 403
    assert c.get(history, headers=receptionist).json() == {"items": [], "capped": False}

    issued = c.post(path + "/tokens", headers=owner | {"Idempotency-Key": uuid4().hex}, json={})
    assert issued.status_code == 201, issued.text
    token = issued.json()
    assert c.patch(path + "/tokens/" + token["id"] + "/cancel", headers=receptionist,
                   json={"expected_version": token["version"]}).status_code == 200
    old_lane, other_lane = uuid4(), uuid4()
    with Session(app.state.engine) as db:
        actor_session = db.get(AccessSession, owner_session_id)
        assert actor_session is not None
        actor = actor_session.user_id
        db.add_all(LiveQueueSession(id=identifier, tenant_id=tenant, service_id=UUID(ids["service_id"]),
                                  business_date=day + timedelta(days=offset), status="closed", closed_at=now)
                   for identifier, offset in ((old_lane, -1), (other_lane, 0)))
        db.flush()
        missed = insert_token(db, lane_id, 100, "skipped")
        insert_token(db, lane_id, 101, "skipped")
        insert_token(db, lane_id, 102, "waiting")
        insert_token(db, lane_id, 103, "called")
        insert_token(db, lane_id, 104, "cancelled", when=midnight - timedelta(microseconds=1))
        insert_token(db, other_lane, 105, "cancelled", when=now)
        insert_token(db, old_lane, 106, "cancelled", when=midnight - timedelta(hours=1))
        db.commit()
    closed = c.patch(path + f"/tokens/{missed}/close-missed", headers=receptionist, json={"expected_version": 1})
    assert closed.status_code == 200, closed.text
    assert c.get(f"/api/v1/queue/sessions/{old_lane}/closed-tickets", headers=owner).json() == {
        "items": [], "capped": False,
    }

    statements: list[str] = []

    def record(_conn, _cursor, statement, _params, _context, _executemany):
        statements.append(statement.lstrip().upper())

    event.listen(app.state.engine, "before_cursor_execute", record)
    try:
        result = c.get(history, headers=manager)
    finally:
        event.remove(app.state.engine, "before_cursor_execute", record)
    assert statements and all(statement.startswith("SELECT") and "FOR UPDATE" not in statement for statement in statements)
    assert result.status_code == 200, result.text
    # Credentialed middleware can canonicalize this to the stricter no-store alone.
    assert "no-store" in result.headers["Cache-Control"] and "public" not in result.headers["Cache-Control"]
    assert result.json() == {"items": [
        {"token_number": 100, "cancelled_at": now.isoformat().replace("+00:00", "Z")},
        {"token_number": token["token_number"], "cancelled_at": now.isoformat().replace("+00:00", "Z")},
    ], "capped": False}

    with Session(app.state.engine) as db:
        for number in range(1000, 1048):
            insert_token(db, lane_id, number, "cancelled", when=midnight)
        db.commit()
    exactly = c.get(history, headers=owner).json()
    assert len(exactly["items"]) == 50 and exactly["capped"] is False
    with Session(app.state.engine) as db:
        insert_token(db, lane_id, 1048, "cancelled", when=midnight)
        db.commit()
    capped = c.get(history, headers=owner).json()
    assert capped["capped"] is True
    assert [row["token_number"] for row in capped["items"]] == [100, token["token_number"], *range(1048, 1000, -1)]
    assert all(set(row) == {"token_number", "cancelled_at"} for row in capped["items"])
    combined = c.get(history + "?include_completed=true", headers=owner).json()
    assert combined["capped"] is True
    assert combined["items"] == [
        {"token_number": row["token_number"], "status": "cancelled", "closed_at": row["cancelled_at"]}
        for row in capped["items"]
    ]
