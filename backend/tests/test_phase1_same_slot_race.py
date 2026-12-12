"""Ordinary concurrent self-booking must create one receipt, token, and event."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ScheduleBooking, ScheduleEvent, Tenant
from test_customer_reschedule import key, slot
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture
BOOKINGS = "/api/v1/schedule/bookings"


def test_distinct_accounts_racing_for_one_published_slot_commit_once(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customers = [login(c) for _ in range(3)]
    headers = [key(customer) for customer in customers]
    start = datetime.now(UTC) + timedelta(days=2)
    shared = slot(c, owner, ids, start)
    separate = slot(c, owner, ids, start + timedelta(hours=1))
    request = {"slot_id": shared}
    view = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
    assert view.status_code == 200 and shared in {row["id"] for row in view.json()}, view.text

    at_once = Barrier(len(customers))

    def book(account: dict[str, str]):
        at_once.wait(timeout=10)
        return c.post(BOOKINGS, headers=account, json=request)

    with ThreadPoolExecutor(max_workers=len(customers)) as pool:
        races = list(pool.map(book, headers))
    assert sorted(result.status_code for result in races) == [201, 409, 409], [result.text for result in races]
    winner = next(index for index, result in enumerate(races) if result.status_code == 201)
    losers = [index for index in range(len(customers)) if index != winner]
    assert all(races[index].json()["code"] == "SLOT_UNAVAILABLE" for index in losers)
    receipt = races[winner].json()
    assert receipt["slot"]["id"] == shared and receipt["status"] == "confirmed" and receipt["token_number"] == 1
    replay = c.post(BOOKINGS, headers=headers[winner], json=request)
    assert replay.status_code == 201 and replay.json() == receipt
    assert c.get(BOOKINGS, headers=customers[winner]).json() == [receipt]
    for index in losers:
        assert c.get(BOOKINGS, headers=customers[index]).json() == []

    tenant = UUID(owner["X-Tenant-ID"])
    booking_id = UUID(receipt["id"])
    with Session(c.app.state.engine) as db:
        rows = db.execute(select(ScheduleBooking.id, ScheduleBooking.slot_id, ScheduleBooking.token_number)
                          .where(ScheduleBooking.tenant_id == tenant)).all()
        assert rows == [(booking_id, UUID(shared), 1)]
        events = db.execute(select(ScheduleEvent.booking_id, ScheduleEvent.action, ScheduleEvent.version)
                            .where(ScheduleEvent.tenant_id == tenant)).all()
        assert events == [(booking_id, "book", 1)]
        assert db.scalar(select(Tenant.last_booking_token).where(Tenant.id == tenant)) == 1

    # A losing customer may still take a different slot; no failed request used a token.
    later = c.post(BOOKINGS, headers=key(customers[losers[0]]), json={"slot_id": separate})
    assert later.status_code == 201, later.text
    assert later.json()["slot"]["id"] == separate and later.json()["token_number"] == 2
