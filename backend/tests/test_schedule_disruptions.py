"""PostgreSQL acceptance for advisory disruption tracking."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_appointment_recovery import _booking, _branch, _resource, _slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_service_modes import _member

schedule_client = schedule_fixture
PATH = "/api/v1/schedule/disruptions"


def window(start: datetime, end: datetime) -> dict[str, str]:
    return {"start_at": start.isoformat(), "end_at": end.isoformat()}


def test_incident_tracks_impact_without_changing_bookings(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c)
    desk = _member(c, owner, "receptionist")
    customer = login(c)
    branch = _branch(c, owner, "Affected branch")
    other = _branch(c, owner, "Unaffected branch")
    equipment = _resource(c, owner, branch["id"], "Affected equipment")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(second=0, microsecond=0)
    left = _slot(c, owner, fields | {"branch_id": branch["id"], "resource_id": equipment["id"]}, start)
    right = _slot(c, owner, fields | {"branch_id": other["id"]}, start + timedelta(hours=1))
    spare = _slot(c, owner, fields | {"branch_id": branch["id"]}, start + timedelta(hours=2))
    affected = _booking(c, customer, left)
    unaffected = _booking(c, login(c), right)

    for subject in [
        {"cause": "branch_closure", "branch_id": branch["id"]},
        {"cause": "staff_absence", "professional_id": fields["professional_id"]},
        {"cause": "equipment_failure", "branch_id": branch["id"], "resource_id": equipment["id"]},
    ]:
        ref = uuid4()
        url = f"{PATH}/{ref}"
        # The first booking overlaps, the second starts exactly at the exclusive end.
        body = subject | window(start + timedelta(minutes=1), start + timedelta(hours=1))
        assert c.put(url, headers=desk, json=body).status_code == 403
        got = c.put(url, headers=owner, json=body)
        assert got.status_code == 200, got.text
        assert got.json()["resolved_at"] is None
        assert got.json()["subject_label"]
        assert c.put(url, headers=owner, json=body).json() == got.json()
        conflict = c.put(url, headers=owner, json=body | {"end_at": (start + timedelta(hours=3)).isoformat()})
        assert conflict.status_code == 409, conflict.text
        impact = c.get(url + "/impact", headers=desk).json()
        assert not impact["has_more"]
        assert len(impact["appointments"]) == 1
        assert impact["appointments"][0]["booking_id"] == str(affected)
        assert set(impact["appointments"][0]) == {"booking_id", "token_number", "starts_at", "ends_at"}
        assert unaffected != affected
        assert c.put(url + "/resolve", headers=desk).status_code == 403
        resolved = c.put(url + "/resolve", headers=owner)
        assert resolved.status_code == 200 and resolved.json()["resolved_at"]
        assert c.put(url + "/resolve", headers=owner).json() == resolved.json()
        assert c.put(url, headers=owner, json=body).json() == resolved.json()

    assert c.get(PATH, headers=owner).json() == {"items": [], "has_more": False}
    history = c.get(PATH, headers=desk, params={"include_resolved": "true", "limit": 2}).json()
    assert len(history["items"]) == 2 and history["has_more"]
    assert c.get("/api/v1/schedule/reschedule-proposals", headers=customer).json() == []
    receipt = c.get("/api/v1/schedule/bookings", headers=customer).json()[0]
    assert receipt["id"] == str(affected) and receipt["status"] == "confirmed"
    assert receipt["slot"]["id"] == str(left)
    assert _booking(c, login(c), spare) != affected


def test_incident_subject_validation_and_tenant_isolation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c)
    foreign, other_fields = setup(c)
    manager = _member(c, owner, "manager")
    branch = _branch(c, owner, "Own branch")
    other = _branch(c, owner, "Own second branch")
    foreign_branch = _branch(c, foreign, "Another tenant")
    equipment = _resource(c, owner, other["id"], "Wrong branch equipment")
    start = datetime.now(UTC) + timedelta(days=1)
    times = window(start, start + timedelta(hours=2))
    url = f"{PATH}/{uuid4()}"
    closure = times | {"cause": "branch_closure", "branch_id": branch["id"]}

    assert c.put(url, headers=manager, json=closure | {"professional_id": fields["professional_id"]}).status_code == 422
    assert c.put(url, headers=manager, json=closure | {"branch_id": foreign_branch["id"]}).status_code == 404
    assert c.put(url, headers=manager, json=times | {"cause": "staff_absence",
                 "professional_id": other_fields["professional_id"]}).status_code == 404
    assert c.put(url, headers=manager, json=times | {"cause": "equipment_failure", "branch_id": branch["id"],
                 "resource_id": equipment["id"]}).status_code == 404
    bad = closure | window(start, start + timedelta(days=8))
    assert c.put(url, headers=manager, json=bad).status_code == 422
    assert c.put(url, headers=manager, json=closure | {"start_at": "2026-12-31T10:00:00"}).status_code == 422
    created = c.put(url, headers=manager, json=closure)
    assert created.status_code == 200, created.text
    assert c.get(PATH, headers=foreign).json()["items"] == []
    assert c.get(url + "/impact", headers=foreign).status_code == 404
    assert c.put(url + "/resolve", headers=foreign).status_code == 404
    assert c.get(PATH, headers=login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404


def test_concurrent_exact_replays_return_same_record(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c)
    start = datetime.now(UTC) + timedelta(days=2)
    url = f"{PATH}/{uuid4()}"
    payload = {"cause": "staff_absence", "professional_id": fields["professional_id"]} | window(
        start, start + timedelta(hours=1),
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(c.put, url, headers=owner, json=payload) for _ in range(2)]
        writes = [future.result() for future in requests]
        assert [item.status_code for item in writes] == [200, 200]
        assert writes[0].json() == writes[1].json()
        requests = [pool.submit(c.put, url + "/resolve", headers=owner) for _ in range(2)]
        resolutions = [future.result() for future in requests]
        assert [item.status_code for item in resolutions] == [200, 200]
        assert resolutions[0].json() == resolutions[1].json()
    assert len(c.get(PATH, headers=owner, params={"include_resolved": "true"}).json()["items"]) == 1


def test_recovery_rechecks_exact_incident_before_sending(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c)
    foreign, foreign_fields = setup(c)
    customer = login(c)
    desk = _member(c, owner, "receptionist")
    branch = _branch(c, owner, "Recovery branch")
    old = _resource(c, owner, branch["id"], "Faulty station")
    backup = _resource(c, owner, branch["id"], "Backup station")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(second=0, microsecond=0)
    assigned = fields | {"branch_id": branch["id"], "resource_id": old["id"]}
    original = _slot(c, owner, assigned, start)
    bad = _slot(c, owner, assigned, start + timedelta(hours=1))
    new = _slot(c, owner, assigned | {"resource_id": backup["id"]}, start + timedelta(hours=2))
    booking = _booking(c, customer, original)
    foreign_incident = uuid4()
    assert c.put(f"{PATH}/{foreign_incident}", headers=foreign, json=window(start, start + timedelta(hours=3)) | {
        "cause": "staff_absence", "professional_id": foreign_fields["professional_id"],
    }).status_code == 200
    active, ended = uuid4(), uuid4()
    incident = window(start, start + timedelta(hours=3)) | {
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": old["id"],
    }
    for ref in (active, ended):
        assert c.put(f"{PATH}/{ref}", headers=owner, json=incident).status_code == 200
    route = f"/api/v1/schedule/reception-bookings/{booking}"
    params = {"cause": "equipment_failure", "incident_id": str(active)}
    reviewed = c.get(route + "/recovery-options", headers=desk, params=params)
    assert reviewed.status_code == 200, reviewed.text
    assert [row["slot_id"] for row in reviewed.json()["options"]] == [str(new)]
    assert c.get(route + "/recovery-options", headers=desk,
                 params=params | {"incident_id": str(foreign_incident)}).status_code == 404
    assert c.get(route + "/recovery-options", headers=desk,
                 params=params | {"cause": "delay"}).json()["code"] == "DISRUPTION_CHANGED"
    assert c.put(f"{PATH}/{ended}/resolve", headers=owner).status_code == 200
    assert c.get(route + "/recovery-options", headers=desk,
                 params=params | {"incident_id": str(ended)}).status_code == 409
    proposal = {"expected_version": 1, "slot_id": str(new), "incident_id": str(active)}
    assert c.post(route + "/proposals", headers=desk,
                  json=proposal | {"incident_id": str(ended)}).json()["code"] == "DISRUPTION_CHANGED"
    assert c.post(route + "/proposals", headers=desk,
                  json=proposal | {"slot_id": str(bad)}).json()["code"] == "DISRUPTION_CHANGED"
    assert c.get("/api/v1/schedule/reschedule-proposals", headers=customer).json() == []
    result = c.post(route + "/proposals", headers=desk, json=proposal)
    assert result.status_code == 201, result.text
    history = "/api/v1/schedule/bookings"
    original_receipt, = c.get(history, headers=customer).json()
    assert (original_receipt["id"], original_receipt["status"], original_receipt["slot"]["id"]) == (
        str(booking), "confirmed", str(original),
    )
    # The alternate was eligible at proposal time. A separate failure can
    # make it unavailable before consent, without cancelling the original.
    late_failure = f"{PATH}/{uuid4()}"
    assert c.put(late_failure, headers=owner, json=incident | {
        "resource_id": backup["id"], "blocks_appointments": True,
    }).status_code == 200
    accept_path = f"/api/v1/schedule/reschedule-proposals/{result.json()['id']}/accept"
    headers = customer | {"Idempotency-Key": uuid4().hex}
    refused = c.post(accept_path, headers=headers, json={})
    assert (refused.status_code, refused.json()["code"]) == (409, "SLOT_UNAVAILABLE")
    still_confirmed, = c.get(history, headers=customer).json()
    assert (still_confirmed["id"], still_confirmed["status"], still_confirmed["slot"]["id"]) == (
        str(booking), "confirmed", str(original),
    )
    assert c.put(late_failure + "/resolve", headers=owner).status_code == 200
    accept = c.post(accept_path, headers=headers, json={})
    assert accept.status_code == 201, accept.text
    assert accept.json()["slot"]["id"] == str(new)


def test_restoring_one_equipment_fault_does_not_clear_other_fault_or_infer_consent(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="Asia/Kolkata")
    desk = _member(c, owner, "receptionist")
    customer = login(c)
    branch = _branch(c, owner, "Recovery clinic")
    primary = _resource(c, owner, branch["id"], "Primary treatment chair")
    backup = _resource(c, owner, branch["id"], "Backup treatment chair")
    starts = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    original_slot = _slot(c, owner, fields | {"branch_id": branch["id"], "resource_id": primary["id"]}, starts)
    backup_start = starts + timedelta(hours=1)
    backup_slot = _slot(c, owner, fields | {"branch_id": branch["id"], "resource_id": backup["id"]},
                        backup_start)
    original_booking = _booking(c, customer, original_slot)

    def report(resource: str, start: datetime, end: datetime) -> str:
        incident = str(uuid4())
        response = c.put(f"{PATH}/{incident}", headers=owner, json=window(start, end) | {
            "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": resource,
            "blocks_appointments": True,
        })
        assert response.status_code == 200, response.text
        return incident

    original_fault = report(primary["id"], starts, starts + timedelta(hours=2))
    proposed = c.post(f"/api/v1/schedule/reception-bookings/{original_booking}/proposals", headers=desk, json={
        "expected_version": 1, "slot_id": str(backup_slot), "incident_id": original_fault,
    })
    assert proposed.status_code == 201, proposed.text
    proposal_id = proposed.json()["id"]
    proposals = "/api/v1/schedule/reschedule-proposals"
    bookings = "/api/v1/schedule/bookings"
    original_receipt, = c.get(bookings, headers=customer).json()
    assert (original_receipt["id"], original_receipt["status"], original_receipt["slot"]["id"]) == (
        str(original_booking), "confirmed", str(original_slot),
    )

    first_backup_fault = report(backup["id"], backup_start, backup_start + timedelta(hours=1))
    second_backup_fault = report(backup["id"], backup_start + timedelta(minutes=10),
                                 backup_start + timedelta(hours=2))
    accept = f"{proposals}/{proposal_id}/accept"
    consent = customer | {"Idempotency-Key": uuid4().hex}
    for resolved in (original_fault, first_backup_fault):
        assert c.put(f"{PATH}/{resolved}/resolve", headers=owner).status_code == 200
        refused = c.post(accept, headers=consent, json={})
        assert (refused.status_code, refused.json()["code"]) == (409, "SLOT_UNAVAILABLE")
        assert c.get(bookings, headers=customer).json() == [original_receipt]
        pending, = c.get(proposals, headers=customer).json()
        assert pending["id"] == proposal_id and pending["status"] == "pending"

    assert c.put(f"{PATH}/{second_backup_fault}/resolve", headers=owner).status_code == 200
    # Restoration is not consent and failed accepts must not apply after capacity returns.
    assert c.get(bookings, headers=customer).json() == [original_receipt]
    pending, = c.get(proposals, headers=customer).json()
    assert pending["id"] == proposal_id and pending["status"] == "pending"
    declined = c.post(f"{proposals}/{proposal_id}/decline", headers=customer, json={})
    assert declined.status_code == 200 and declined.json()["status"] == "declined"
    refused = c.post(accept, headers=consent, json={})
    assert (refused.status_code, refused.json()["code"]) == (409, "PROPOSAL_NOT_ACTIVE")
    assert c.get(bookings, headers=customer).json() == [original_receipt]
    assert _booking(c, login(c), backup_slot)  # Restored capacity is no longer blocked or held.


def test_equipment_fault_during_turnaround_keeps_exact_end_available(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    neighbor, neighbor_fields = setup(c, timezone="UTC")
    affected_customer, neighbor_customer, new_customer = (login(c) for _ in range(3))
    branch = _branch(c, owner, "Turnaround clinic")
    equipment = _resource(c, owner, branch["id"], "Sterilizing chair")
    fields |= {"branch_id": branch["id"], "resource_id": equipment["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    original = _slot(c, owner, fields, start, buffer=15)
    blocked = _slot(c, owner, fields, start + timedelta(minutes=45))
    boundary = _slot(c, owner, fields, start + timedelta(minutes=75))
    neighbor_slot = _slot(c, neighbor, neighbor_fields, start + timedelta(minutes=45))
    affected = _booking(c, affected_customer, original)
    _booking(c, neighbor_customer, neighbor_slot)
    bookings = "/api/v1/schedule/bookings"
    before_affected = c.get(bookings, headers=affected_customer).json()
    before_neighbor = c.get(bookings, headers=neighbor_customer).json()

    fault_end = start + timedelta(minutes=75)
    incident = f"{PATH}/{uuid4()}"
    reported = c.put(incident, headers=owner, json=window(start + timedelta(minutes=35), fault_end) | {
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": equipment["id"],
        "blocks_appointments": True,
    })
    assert reported.status_code == 200, reported.text
    impact = c.get(incident + "/impact", headers=desk)
    assert impact.status_code == 200, impact.text
    assert [row["booking_id"] for row in impact.json()["appointments"]] == [str(affected)]
    assert datetime.fromisoformat(impact.json()["appointments"][0]["ends_at"]) == start + timedelta(minutes=45)
    assert c.get(PATH, headers=neighbor).json() == {"items": [], "has_more": False}

    def catalog() -> set[str]:
        response = c.get("/api/v1/schedule/catalog", params={
            "tenant_id": owner["X-Tenant-ID"], "day": start.date().isoformat(),
        })
        assert response.status_code == 200, response.text
        return {row["id"] for row in response.json()}

    assert str(blocked) not in catalog()
    assert str(boundary) in catalog()
    refused = c.post(bookings, headers=new_customer | {"Idempotency-Key": uuid4().hex},
                     json={"slot_id": str(blocked)})
    assert (refused.status_code, refused.json()["code"]) == (409, "SLOT_UNAVAILABLE"), refused.text
    _booking(c, new_customer, boundary)

    restored = c.put(incident + "/resolve", headers=owner)
    assert restored.status_code == 200, restored.text
    assert str(blocked) in catalog()
    assert c.get(bookings, headers=affected_customer).json() == before_affected
    assert c.get(bookings, headers=neighbor_customer).json() == before_neighbor


def test_restored_equipment_allows_original_check_in_without_reserving_backup(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    customer, other = login(c), login(c)
    branch = _branch(c, owner, "Synthetic imaging clinic")
    original_machine = _resource(c, owner, branch["id"], "Primary scanner")
    backup_machine = _resource(c, owner, branch["id"], "Backup scanner")
    scope = fields | {"branch_id": branch["id"]}
    schedule = "/api/v1/schedule"
    start = (datetime.now(UTC) + timedelta(days=1)).replace(hour=15, minute=0, second=0, microsecond=0)
    original = _slot(c, owner, scope | {"resource_id": original_machine["id"]}, start)
    backup = _slot(c, owner, scope | {"resource_id": backup_machine["id"]}, start + timedelta(hours=1))
    reservation = _booking(c, customer, original)
    bookings = schedule + "/bookings"
    [baseline] = c.get(bookings, headers=customer).json()

    incident_id = str(uuid4())
    incident = f"{PATH}/{incident_id}"
    reported = c.put(incident, headers=owner, json=window(start, start + timedelta(hours=2)) | {
        "cause": "equipment_failure", "branch_id": branch["id"],
        "resource_id": original_machine["id"], "blocks_appointments": True,
    })
    assert reported.status_code == 200, reported.text
    reception = f"{schedule}/reception-bookings/{reservation}"
    reviewed = c.get(reception + "/recovery-options", headers=desk,
                     params={"cause": "equipment_failure", "incident_id": incident_id})
    assert reviewed.status_code == 200, reviewed.text
    assert [option["slot_id"] for option in reviewed.json()["options"]] == [str(backup)]
    proposed = c.post(reception + "/proposals", headers=desk,
                      json={"expected_version": baseline["version"], "slot_id": str(backup), "incident_id": incident_id})
    assert proposed.status_code == 201, proposed.text
    proposal = proposed.json()
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    assert c.get(bookings, headers=customer).json() == [baseline]

    listed = c.get(schedule + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
    assert listed.status_code == 200, listed.text
    assert [entry["id"] for entry in listed.json()] == [str(backup)]
    checked = c.patch(reception, headers=desk, json={"action": "check_in", "expected_version": baseline["version"]})
    assert checked.status_code == 200 and checked.json()["status"] == "checked_in", checked.text
    old_choice = c.post(f"{schedule}/reschedule-proposals/{proposal['id']}/accept",
                        headers=customer | {"Idempotency-Key": uuid4().hex}, json={})
    assert old_choice.status_code == 409, old_choice.text
    neighboring = _booking(c, other, backup)
    [retained] = c.get(bookings, headers=customer).json()
    assert (retained["id"], retained["slot"]["id"], retained["status"], retained["token_number"]) == (
        str(reservation), str(original), "checked_in", baseline["token_number"],
    )
    [other_visit] = c.get(bookings, headers=other).json()
    assert (other_visit["id"], other_visit["slot"]["id"], other_visit["status"], other_visit["token_number"]) == (
        str(neighboring), str(backup), "confirmed", baseline["token_number"] + 1,
    )


def test_midnight_branch_closure_respects_both_edges_of_equipped_slots(schedule_client: TestClient) -> None:
    from zoneinfo import ZoneInfo

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, fields = setup(c, timezone=zone.key)
    branch = _branch(c, owner, "Overnight treatment branch")
    equipment = _resource(c, owner, branch["id"], "Overnight treatment room")
    patient, next_customer = login(c), login(c)
    day = datetime.now(zone).date() + timedelta(days=2)
    midnight = datetime.combine(day, datetime.min.time(), zone)
    assigned = fields | {"branch_id": branch["id"], "resource_id": equipment["id"]}
    prior = _slot(c, owner, assigned, midnight - timedelta(minutes=40), buffer=10)
    blocked = _slot(c, owner, assigned, midnight)
    first_open = _slot(c, owner, assigned, midnight + timedelta(minutes=30))
    booked = _booking(c, patient, prior)
    bookings = "/api/v1/schedule/bookings"
    [receipt] = c.get(bookings, headers=patient).json()
    assert datetime.fromisoformat(receipt["slot"]["ends_at"]) == midnight
    assert midnight.astimezone(UTC).date() == day - timedelta(days=1)

    incident = f"{PATH}/{uuid4()}"
    closed_until = midnight + timedelta(minutes=30)
    created = c.put(incident, headers=owner, json=window(midnight, closed_until) | {
        "cause": "branch_closure", "branch_id": branch["id"], "blocks_appointments": True,
    })
    assert created.status_code == 200, created.text
    impact = c.get(incident + "/impact", headers=owner)
    assert impact.status_code == 200 and impact.json()["appointments"] == [], impact.text
    assert c.get(bookings, headers=patient).json() == [receipt]

    def catalog() -> list[str]:
        response = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day})
        assert response.status_code == 200, response.text
        return [row["id"] for row in response.json()]

    assert catalog() == [str(first_open)]
    _booking(c, next_customer, first_open)
    [kept] = c.get(bookings, headers=next_customer).json()
    assert datetime.fromisoformat(kept["slot"]["starts_at"]) == closed_until
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    assert catalog() == [str(blocked)]
    assert c.get(bookings, headers=next_customer).json() == [kept]
    assert c.get(bookings, headers=patient).json() == [receipt]
    assert receipt["id"] == str(booked)
