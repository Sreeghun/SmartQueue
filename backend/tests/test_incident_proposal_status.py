"""Private proposal decision tracking in disposable PostgreSQL."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import RescheduleProposal
from test_appointment_recovery import _booking, _slot
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_exact_incident_decisions_stay_private_and_available_after_resolution(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, fields = setup(c)
    foreign, _ = setup(c)
    desk = _member(c, owner, "receptionist")
    counter = _member(c, owner, "counter_staff")
    start = datetime.now(UTC) + timedelta(days=2)
    incident = str(uuid4())
    disruption = "/api/v1/schedule/disruptions/" + incident
    status_path = disruption + "/proposals"
    assert c.put(disruption, headers=owner, json={
        "cause": "staff_absence", "professional_id": fields["professional_id"],
        "start_at": start.isoformat(), "end_at": (start + timedelta(hours=12)).isoformat(),
    }).status_code == 200
    backup = c.post("/api/v1/schedule/professionals", headers=owner,
                    json={"name": "Backup staff", "specialty": "Testing"}).json()["id"]
    receipts: dict[str, str] = {}
    for sequence, decision in enumerate(("pending", "accepted", "declined", "superseded", "expired", "manual")):
        original_at = start + timedelta(hours=sequence)
        original = _slot(c, owner, fields, original_at)
        alternative = _slot(c, owner, fields | {"professional_id": backup},
                            original_at + timedelta(minutes=35))
        customer = login(c)
        booking = _booking(c, customer, original)
        issue = f"/api/v1/schedule/reception-bookings/{booking}/proposals"
        response = c.post(issue, headers=desk, json={"slot_id": str(alternative), "expected_version": 1,
                          **({"incident_id": incident} if decision != "manual" else {})})
        # Recovery returns the best five candidates. Consume/close each alternative before the next,
        # and there are at most five available options at the time of each issuance.
        assert response.status_code == 201, response.text
        record = response.json()
        receipts[decision] = record["id"]
        if decision in {"accepted", "declined"}:
            action = "decline" if decision == "declined" else "accept"
            command = f"/api/v1/schedule/reschedule-proposals/{record['id']}/{action}"
            answer = c.post(command, headers=customer | {"Idempotency-Key": uuid4().hex}, json={})
            assert answer.status_code == (200 if decision == "declined" else 201), answer.text
        elif decision == "superseded":
            cancelled = c.patch(f"/api/v1/schedule/bookings/{booking}", headers=customer,
                                json={"action": "cancel", "expected_version": 1})
            assert cancelled.status_code == 200, cancelled.text
        elif decision == "expired":
            with Session(c.app.state.engine) as db, db.begin():
                row = db.get(RescheduleProposal, UUID(record["id"]))
                assert row is not None
                row.expires_at = datetime.now(UTC) - timedelta(minutes=1)

    assert c.get(status_path, headers=foreign).status_code == 404
    assert c.get(status_path, headers=counter).status_code == 403
    assert c.get(status_path, headers=login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    assert c.get(status_path, headers=desk, params={"limit": 51}).status_code == 422
    assert c.get(status_path, headers=desk, params={"offset": -1}).status_code == 422

    assert c.put(disruption + "/resolve", headers=owner).status_code == 200
    observed = {}
    for offset in (0, 2, 4):
        response = c.get(status_path, headers=desk, params={"limit": 2, "offset": offset})
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        data = response.json()
        assert data["has_more"] is (offset < 4)
        for item in data["items"]:
            assert set(item) == {"proposal_id", "token_number", "status", "original_starts_at",
                                 "proposed_starts_at", "expires_at"}
            assert item["proposal_id"] not in observed
            assert item["token_number"] > 0
            observed[item["proposal_id"]] = item["status"]
    assert observed == {ref: decision for decision, ref in receipts.items() if decision != "manual"}
