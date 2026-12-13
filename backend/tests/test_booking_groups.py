"""Group checkout, lifecycle and race coverage on disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta
from threading import Barrier
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.models import ScheduleBooking, ScheduleBookingGroup, ScheduleSlot, Tenant
from test_customer_reschedule import key, slot
from test_locations import _branch, _resource
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_slot_assignments import professional

schedule_client = schedule_fixture
SCHEDULE = "/api/v1/schedule"
GROUPS = SCHEDULE + "/booking-groups"
BOOKINGS = SCHEDULE + "/bookings"
PROFILES = "/api/v1/account/dependents"


def dependent(c: TestClient, owner: dict[str, str]) -> dict[str, str]:
    result = c.post(PROFILES, headers=owner, json={"name": "Synthetic attendee", "confirm_authority": True})
    assert result.status_code == 201, result.text
    return result.json()


def items(*slot_ids: str) -> dict:
    return {"items": [{"slot_id": slot_id} for slot_id in slot_ids]}


def counts(c: TestClient, owner: dict[str, str]) -> tuple[int, int, int]:
    tenant_id = UUID(owner["X-Tenant-ID"])
    with Session(c.app.state.engine) as db:
        bookings = db.scalar(select(func.count()).select_from(ScheduleBooking).where(
            ScheduleBooking.tenant_id == tenant_id))
        groups = db.scalar(select(func.count()).select_from(ScheduleBookingGroup).where(
            ScheduleBookingGroup.tenant_id == tenant_id))
        tokens = db.scalar(select(Tenant.last_booking_token).where(Tenant.id == tenant_id))
    assert bookings is not None and groups is not None and tokens is not None
    return bookings, groups, tokens


def test_parallel_attendees_private_receipt_and_stable_replay(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, outsider = login(c), login(c)
    profile = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=3)
    second_provider = ids | professional(c, owner, "Parallel staff")
    a, b = slot(c, owner, ids, start), slot(c, owner, second_provider, start)
    body = items(a, b)
    body["items"][1]["dependent_id"] = profile["id"]
    headers = key(customer)
    assert c.post(GROUPS, json=body).status_code == 401
    preview = c.post(GROUPS + "/preview", headers=customer, json=body)
    assert preview.status_code == 200, preview.text
    assert counts(c, owner) == (0, 0, 0)
    result = c.post(GROUPS, headers=headers, json=body)
    assert result.status_code == 201, result.text
    receipt = result.json()
    assert receipt["estimated_finish"] == preview.json()["estimated_finish"]
    assert [item["token_number"] for item in receipt["items"]] == [1, 2]
    assert "dependent" not in receipt["items"][0]
    assert receipt["items"][1]["dependent"] == profile
    path = GROUPS + "/" + receipt["id"]
    assert c.get(path, headers=outsider).status_code == 404
    assert c.get(path, headers=owner).status_code == 404
    assert c.get(GROUPS, headers=outsider).json() == []
    assert c.get(GROUPS, headers=customer).json()[0]["id"] == receipt["id"]
    staff_bookings = c.get(SCHEDULE + "/reception-bookings", headers=owner)
    assert staff_bookings.status_code == 200 and profile["name"] not in staff_bookings.text
    assert "group_id" not in staff_bookings.text
    for item in receipt["items"]:
        operation = c.patch(SCHEDULE + "/reception-bookings/" + item["id"], headers=owner,
                            json={"action": "check_in", "expected_version": 1})
        assert operation.status_code == 200, operation.text
        assert operation.json()["status"] == "checked_in"
    assert c.delete(PROFILES + "/" + profile["id"], headers=customer).status_code == 204
    assert c.post(GROUPS, headers=headers, json=body).json() == receipt
    assert c.post(GROUPS, headers=headers, json=items(b, a)).json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert {item["status"] for item in c.get(path, headers=customer).json()["items"]} == {"checked_in"}
    assert counts(c, owner) == (2, 1, 2)
    with Session(c.app.state.engine) as db:
        row = db.get(ScheduleBookingGroup, UUID(receipt["id"]))
        assert row is not None and profile["name"] not in str(row.receipt)


def test_multiservice_deadline_cancel_and_individual_move(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    service = c.post("/api/v1/services", headers=owner, json={
        "name": "Second synthetic service", "duration_min": 25, "capacity": 1,
    })
    assert service.status_code == 201, service.text
    second = ids | {"service_id": service.json()["id"]}
    start = datetime.now(UTC) + timedelta(days=2)
    a = slot(c, owner, ids, start)
    b = slot(c, owner, second, start + timedelta(hours=1))
    replacement = slot(c, owner, second, start + timedelta(hours=2))
    body = items(a, b) | {"deadline": (start + timedelta(hours=1, minutes=10)).isoformat()}
    preview = c.post(GROUPS + "/preview", headers=customer, json=body)
    assert preview.status_code == 200, preview.text
    assert preview.json()["risk"] == "at_risk"
    headers = key(customer)
    assert c.post(GROUPS, headers=headers, json=body).json()["code"] == "DEADLINE_RISK"
    assert counts(c, owner) == (0, 0, 0)
    body["accept_risk"] = True
    created = c.post(GROUPS, headers=headers, json=body)
    assert created.status_code == 201, created.text
    receipt = created.json()
    a_booking, b_booking = receipt["items"]
    path = GROUPS + "/" + receipt["id"]
    rejected = c.post(f"{BOOKINGS}/{b_booking['id']}/reschedule", headers=key(customer),
                      json={"slot_id": replacement, "expected_version": 1})
    assert rejected.status_code == 422 and rejected.json()["code"] == "INVALID_DEADLINE", rejected.text
    assert c.get(path, headers=customer).json()["items"][1]["id"] == b_booking["id"]
    moved = c.post(f"{BOOKINGS}/{b_booking['id']}/reschedule", headers=key(customer),
                   json={"slot_id": replacement, "expected_version": 1, "deadline": None})
    assert moved.status_code == 201, moved.text
    cancelled = c.patch(f"{BOOKINGS}/{a_booking['id']}", headers=customer,
                        json={"action": "cancel", "expected_version": 1})
    assert cancelled.status_code == 200, cancelled.text
    current = c.get(path, headers=customer).json()
    assert [(item["id"], item["status"]) for item in current["items"]] == [
        (a_booking["id"], "cancelled"), (moved.json()["id"], "confirmed"),
    ]
    assert c.post(GROUPS, headers=headers, json=body).json() == receipt
    assert counts(c, owner) == (3, 1, 3)


def test_group_rejection_leaves_slots_and_counter_untouched(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    foreign, other_ids = setup(c, timezone="UTC")
    customer, outsider = login(c), login(c)
    profile = dependent(c, outsider)
    archived = dependent(c, customer)
    assert c.delete(PROFILES + "/" + archived["id"], headers=customer).status_code == 204
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    a = slot(c, owner, ids, start)
    b = slot(c, owner, ids | professional(c, owner, "Overlap staff"), start + timedelta(minutes=15))
    other = slot(c, foreign, other_ids, start)
    fresh = slot(c, owner, ids, start + timedelta(days=1))
    for rejected, code in ((items(a, b), "CUSTOMER_OVERLAP"), (items(a, other), "RESOURCE_NOT_FOUND")):
        assert c.post(GROUPS, headers=key(customer), json=rejected).json()["code"] == code
        assert counts(c, owner) == (0, 0, 0)
    for profile_id in (profile["id"], archived["id"]):
        rejected = items(a, b)
        rejected["items"][1]["dependent_id"] = profile_id
        assert c.post(GROUPS, headers=key(customer), json=rejected).status_code == 404
        assert counts(c, owner) == (0, 0, 0)
    assert c.put(SCHEDULE + "/appointment-closures", headers=owner,
                 json={"day": (start + timedelta(days=1)).date().isoformat()}).status_code == 200
    assert c.post(GROUPS, headers=key(customer), json=items(a, fresh)).json()["code"] == "SLOT_UNAVAILABLE"
    assert counts(c, owner) == (0, 0, 0)
    assert c.post(BOOKINGS, headers=key(customer), json={"slot_id": a}).status_code == 201
    assert counts(c, owner) == (1, 0, 1)


def test_resource_conflict_and_account_limit_are_atomic(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    attendee = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=3)
    branch = _branch(c, owner, "Test branch")
    resource = _resource(c, owner, branch["id"], "Test equipment")
    other_ids = ids | professional(c, owner, "Resource contender")
    a, b = slot(c, owner, ids, start), slot(c, owner, other_ids, start)
    # Synthetic legacy clash to exercise checkout's defensive check independently of publication.
    with Session(c.app.state.engine) as db:
        db.execute(update(ScheduleSlot).where(ScheduleSlot.id.in_([UUID(a), UUID(b)])).values(
            branch_id=UUID(branch["id"]), resource_id=UUID(resource["id"])))
        db.commit()
    body = items(a, b)
    body["items"][1]["dependent_id"] = attendee["id"]
    assert c.post(GROUPS, headers=key(customer), json=body).json()["code"] == "SLOT_UNAVAILABLE"
    assert counts(c, owner) == (0, 0, 0)
    eligible = [slot(c, owner, ids, start + timedelta(hours=index)) for index in range(1, 7)]
    for slot_id in eligible[:4]:
        assert c.post(BOOKINGS, headers=key(customer), json={"slot_id": slot_id}).status_code == 201
    assert c.post(GROUPS, headers=key(customer), json=items(*eligible[-2:])).json()["code"] == "ACTIVE_BOOKING_LIMIT"
    assert counts(c, owner) == (4, 0, 4)
    assert c.post(BOOKINGS, headers=key(customer), json={"slot_id": eligible[-1]}).status_code == 201
    assert counts(c, owner) == (5, 0, 5)


def test_same_attendee_itinerary_stays_at_one_active_location(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    east, west, retired = [_branch(c, owner, name) for name in
                           ("Synthetic East", "Synthetic West", "Synthetic retired")]
    start = datetime.now(UTC) + timedelta(days=3)
    a, b, alternate, archived = [
        slot(c, owner, ids | {"branch_id": branch["id"]}, start + timedelta(hours=index))
        for index, branch in enumerate((east, east, west, retired))
    ]
    assert c.patch("/api/v1/branches/" + retired["id"], headers=owner,
                   json={"expected_version": 1, "active": False}).status_code == 200
    assert c.post(GROUPS, headers=key(customer), json=items(a, archived)).json()["code"] == "SLOT_UNAVAILABLE"
    assert c.post(GROUPS, headers=key(customer), json=items(a, alternate)).json()["code"] == "GROUP_BRANCH_CHANGE"
    assert counts(c, owner) == (0, 0, 0)
    created = c.post(GROUPS, headers=key(customer), json=items(a, b))
    assert created.status_code == 201, created.text
    receipt = created.json()
    original = receipt["items"][1]
    result = c.post(f"{BOOKINGS}/{original['id']}/reschedule", headers=key(customer),
                    json={"slot_id": alternate, "expected_version": 1})
    assert result.status_code == 409 and result.json()["code"] == "GROUP_BRANCH_CHANGE", result.text
    assert counts(c, owner) == (2, 1, 2)
    current = c.get(GROUPS + "/" + receipt["id"], headers=customer).json()["items"][1]
    assert current["id"] == original["id"] and current["status"] == "confirmed"


def test_single_and_group_share_attendee_overlap_across_tenants(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    foreign, other_ids = setup(c)
    customer = login(c)
    attendee = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=3)
    first = slot(c, foreign, other_ids, start)
    a = slot(c, owner, ids, start + timedelta(minutes=15))
    b = slot(c, owner, ids, start + timedelta(hours=2))
    c_slot = slot(c, foreign, other_ids, start + timedelta(hours=2))
    assert c.post(BOOKINGS, headers=key(customer), json={"slot_id": first}).status_code == 201
    assert c.post(GROUPS, headers=key(customer), json=items(a, b)).json()["code"] == "CUSTOMER_OVERLAP"
    body = {"items": [{"slot_id": a, "dependent_id": attendee["id"]}, {"slot_id": b}]}
    group = c.post(GROUPS, headers=key(customer), json=body)
    assert group.status_code == 201, group.text
    assert c.post(BOOKINGS, headers=key(customer), json={"slot_id": c_slot}).json()["code"] == "CUSTOMER_OVERLAP"
    other_attendee = c.post(BOOKINGS, headers=key(customer),
                            json={"slot_id": c_slot, "dependent_id": attendee["id"]})
    assert other_attendee.status_code == 201, other_attendee.text


def test_dependent_archive_racing_group_checkout_is_atomic(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    profile = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=3)
    first, second = [slot(c, owner, ids, start + timedelta(hours=i)) for i in range(2)]
    body = items(first, second)
    body["items"][1]["dependent_id"] = profile["id"]
    checkout_headers = key(customer)
    start_together = Barrier(2)
    profile_url = f"{PROFILES}/{profile['id']}"

    def archive() -> int:
        start_together.wait(timeout=10)
        return c.delete(profile_url, headers=customer).status_code

    def checkout():
        start_together.wait(timeout=10)
        return c.post(GROUPS, headers=checkout_headers, json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        archiving = pool.submit(archive)
        booking = pool.submit(checkout)
        assert archiving.result(timeout=20) == 204
        result = booking.result(timeout=20)

    assert c.get(PROFILES, headers=customer).json() == {"items": []}
    retry = c.post(GROUPS, headers=checkout_headers, json=body)
    if result.status_code == 201:
        receipt = result.json()
        assert receipt["items"][1]["dependent"] == profile
        assert retry.status_code == 201 and retry.json() == receipt
        assert counts(c, owner) == (2, 1, 2)
    else:
        assert result.status_code == retry.status_code == 404, result.text
        assert result.json()["code"] == retry.json()["code"] == "RESOURCE_NOT_FOUND"
        assert counts(c, owner) == (0, 0, 0)
        assert c.post(BOOKINGS, headers=key(customer), json={"slot_id": first}).status_code == 201
        assert counts(c, owner) == (1, 0, 1)


def test_competing_groups_commit_once_and_retry_once(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    start = datetime.now(UTC) + timedelta(days=3)
    shared, extra_a, extra_b = [slot(c, owner, ids, start + timedelta(hours=index)) for index in range(3)]
    first, second = key(login(c)), key(login(c))
    with ThreadPoolExecutor(max_workers=3) as pool:
        outcomes = [future.result() for future in (
            pool.submit(c.post, GROUPS, headers=first, json=items(shared, extra_a)),
            pool.submit(c.post, GROUPS, headers=second, json=items(shared, extra_b)),
            pool.submit(c.post, GROUPS, headers=first, json=items(shared, extra_a)),
        )]
    assert outcomes[0].status_code == outcomes[2].status_code
    assert sorted({response.status_code for response in outcomes}) == [201, 409]
    if outcomes[0].status_code == 201:
        assert outcomes[0].json() == outcomes[2].json()
    else:
        first_error, retry_error = outcomes[0].json(), outcomes[2].json()
        assert first_error["message"] == retry_error["message"]
        assert UUID(first_error["request_id"]) != UUID(retry_error["request_id"])
    for response in outcomes:
        if response.status_code == 409:
            assert response.json()["code"] == "SLOT_UNAVAILABLE"
    assert counts(c, owner) == (2, 1, 2)


def test_group_checkout_rechecks_new_closure_at_buffered_local_midnight(schedule_client: TestClient) -> None:
    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone=zone.key)
    customer, retained_customer = login(c), login(c)
    attendee = dependent(c, customer)
    closed_day = datetime.now(zone).date() + timedelta(days=4)
    midnight = datetime.combine(closed_day, time.min, zone)
    assert midnight.astimezone(UTC).date() < closed_day
    second = ids | professional(c, owner, "Second synthetic professional")

    def buffered_slot(provider: dict[str, str], before: int, buffer: int) -> str:
        response = c.post(SCHEDULE + "/slots", headers=owner, json=provider | {
            "starts_at": (midnight - timedelta(minutes=before)).isoformat(),
            "published": True, "buffer_min": buffer,
        })
        assert response.status_code == 201, response.text
        assert datetime.fromisoformat(response.json()["ends_at"]) == midnight + timedelta(minutes=30 + buffer - before)
        return str(response.json()["id"])

    exact, crossing = buffered_slot(ids, 60, 30), buffered_slot(second, 30, 10)
    retained_slot = slot(c, owner, ids, midnight + timedelta(hours=1))
    retained = c.post(BOOKINGS, headers=key(retained_customer), json={"slot_id": retained_slot})
    assert retained.status_code == 201, retained.text
    body = {"items": [{"slot_id": exact}, {"slot_id": crossing, "dependent_id": attendee["id"]}]}
    request_headers = key(customer)
    assert c.post(GROUPS + "/preview", headers=customer, json=body).status_code == 200
    assert counts(c, owner) == (1, 0, 1)

    closures = SCHEDULE + "/appointment-closures"
    assert c.put(closures, headers=owner, json={"day": closed_day.isoformat()}).status_code == 200
    checked = c.post(GROUPS, headers=request_headers, json=body)
    assert checked.status_code == 409 and checked.json()["code"] == "SLOT_UNAVAILABLE", checked.text
    assert counts(c, owner) == (1, 0, 1)
    assert c.get(GROUPS, headers=customer).json() == []

    assert c.delete(f"{closures}/{closed_day}", headers=owner).status_code == 200
    assert counts(c, owner) == (1, 0, 1)
    accepted = c.post(GROUPS, headers=request_headers, json=body)
    assert accepted.status_code == 201, accepted.text
    receipt = accepted.json()
    assert [(item["slot"]["id"], item["token_number"]) for item in receipt["items"]] == [(exact, 2), (crossing, 3)]
    replay = c.post(GROUPS, headers=request_headers, json=body)
    assert replay.status_code == 201 and replay.json() == receipt
    assert counts(c, owner) == (3, 1, 3)

    [current] = c.get(BOOKINGS, headers=retained_customer).json()
    before = retained.json()
    assert (current["id"], current["version"], current["status"], current["slot"]["id"]) == (
        before["id"], before["version"], "confirmed", retained_slot,
    )


def test_group_checkout_retries_after_another_customer_releases_one_slot(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, other = login(c), login(c)
    profile = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=3)
    first, second, retained_slot = [
        slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3)
    ]
    body = {"items": [{"slot_id": first}, {"slot_id": second, "dependent_id": profile["id"]}]}
    checkout = key(customer)
    retained = c.post(BOOKINGS, headers=key(other), json={"slot_id": retained_slot})
    assert retained.status_code == 201, retained.text
    preview = c.post(GROUPS + "/preview", headers=customer, json=body)
    assert preview.status_code == 200, preview.text

    competing = c.post(BOOKINGS, headers=key(other), json={"slot_id": second})
    assert competing.status_code == 201, competing.text
    rejected = c.post(GROUPS, headers=checkout, json=body)
    assert rejected.status_code == 409 and rejected.json()["code"] == "SLOT_UNAVAILABLE", rejected.text
    assert c.get(GROUPS, headers=customer).json() == []
    assert counts(c, owner) == (2, 0, 2)

    occupied = competing.json()
    released = c.patch(f"{BOOKINGS}/{occupied['id']}", headers=other,
                       json={"action": "cancel", "expected_version": occupied["version"]})
    assert released.status_code == 200 and released.json()["status"] == "cancelled", released.text
    assert counts(c, owner) == (2, 0, 2)

    accepted = c.post(GROUPS, headers=checkout, json=body)
    assert accepted.status_code == 201, accepted.text
    receipt = accepted.json()
    assert [(item["slot"]["id"], item["token_number"]) for item in receipt["items"]] == [(first, 3), (second, 4)]
    assert receipt["items"][1]["dependent"] == profile
    replay = c.post(GROUPS, headers=checkout, json=body)
    assert replay.status_code == 201 and replay.json() == receipt
    assert counts(c, owner) == (4, 1, 4)
    previous = retained.json()
    other_history = c.get(BOOKINGS, headers=other).json()
    unchanged = next(item for item in other_history if item["id"] == previous["id"])
    assert (unchanged["status"], unchanged["version"], unchanged["slot"]["id"]) == (
        "confirmed", previous["version"], retained_slot,
    )


def test_multiservice_group_waits_for_both_staff_and_equipment_recovery(schedule_client: TestClient) -> None:
    from uuid import uuid4

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    branch = _branch(c, owner, "Synthetic recovery branch")
    equipment = _resource(c, owner, branch["id"], "Synthetic recovery equipment")
    second_service = c.post("/api/v1/services", headers=owner, json={
        "name": "Second synthetic service", "duration_min": 25, "capacity": 1,
    })
    assert second_service.status_code == 201, second_service.text
    other = {"service_id": second_service.json()["id"]} | professional(c, owner, "Second synthetic professional")
    scope = {"branch_id": branch["id"]}
    start = (datetime.now(UTC) + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0)
    later = start + timedelta(hours=1)
    first = slot(c, owner, ids | scope, start)
    second = slot(c, owner, other | scope | {"resource_id": equipment["id"]}, later)
    body = items(first, second)
    checkout = key(customer)
    reviewed = c.post(GROUPS + "/preview", headers=customer, json=body)
    assert reviewed.status_code == 200, reviewed.text

    staff_absence, equipment_failure = [f"{SCHEDULE}/disruptions/{uuid4()}" for _ in range(2)]
    for incident, from_time, affected in (
        (staff_absence, start, {"cause": "staff_absence", "professional_id": ids["professional_id"]}),
        (equipment_failure, later, {"cause": "equipment_failure", "branch_id": branch["id"],
                                    "resource_id": equipment["id"]}),
    ):
        response = c.put(incident, headers=owner, json=affected | {
            "blocks_appointments": True, "start_at": from_time.isoformat(),
            "end_at": (from_time + timedelta(minutes=40)).isoformat(),
        })
        assert response.status_code == 200, response.text

    def available() -> set[str]:
        response = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
        assert response.status_code == 200, response.text
        return {entry["id"] for entry in response.json()}

    def reject_without_partial_booking() -> None:
        result = c.post(GROUPS, headers=checkout, json=body)
        assert result.status_code == 409 and result.json()["code"] == "SLOT_UNAVAILABLE", result.text
        assert counts(c, owner) == (0, 0, 0)
        assert c.get(GROUPS, headers=customer).json() == []

    assert available() == set()
    reject_without_partial_booking()
    resolved = c.put(staff_absence + "/resolve", headers=owner)
    assert resolved.status_code == 200, resolved.text
    assert available() == {first}
    reject_without_partial_booking()

    resolved = c.put(equipment_failure + "/resolve", headers=owner)
    assert resolved.status_code == 200, resolved.text
    assert available() == {first, second}
    assert counts(c, owner) == (0, 0, 0)
    confirmed = c.post(GROUPS, headers=checkout, json=body)
    assert confirmed.status_code == 201, confirmed.text
    receipt = confirmed.json()
    assert [(visit["slot"]["id"], visit["token_number"]) for visit in receipt["items"]] == [(first, 1), (second, 2)]
    replay = c.post(GROUPS, headers=checkout, json=body)
    assert replay.status_code == 201 and replay.json() == receipt
    assert counts(c, owner) == (2, 1, 2)


def test_stopping_rolling_rule_preserves_group_and_already_published_adjacent_slot(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, adjacent = login(c), login(c)
    day = datetime.now(UTC).date() + timedelta(days=2)
    rules = SCHEDULE + "/recurring"
    policy = {"first_date": day.isoformat(), "opens": "09:00", "closes": "10:30",
              "weekdays": [day.weekday()], "horizon_days": 7, "buffer_min": 0}

    def catalog() -> list[str]:
        response = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day.isoformat()})
        assert response.status_code == 200, response.text
        return [row["id"] for row in response.json()]

    made = c.post(rules, headers=owner, json=fields | policy)
    assert made.status_code == 201 and made.json()["created"] == 3, made.text
    path = f"{rules}/{made.json()['id']}"
    first, second, third = catalog()
    payload = items(first, second)
    headers = key(customer)
    result = c.post(GROUPS, headers=headers, json=payload)
    assert result.status_code == 201, result.text
    receipt = result.json()
    group_path = f"{GROUPS}/{receipt['id']}"
    assert catalog() == [third]

    stopped = c.post(path + "/stop", headers=owner)
    assert stopped.status_code == 200 and not stopped.json()["active"], stopped.text
    revised = c.patch(path, headers=owner, json=policy | {"opens": "10:30", "closes": "11:00"})
    assert revised.status_code == 200 and not revised.json()["active"], revised.text
    assert catalog() == [third]  # Stop does not unpublish existing slots.
    assert c.get(group_path, headers=customer).json() == receipt
    assert c.post(GROUPS, headers=headers, json=payload).json() == receipt
    assert counts(c, owner) == (2, 1, 2)

    added = c.post(BOOKINGS, headers=key(adjacent), json={"slot_id": third})
    assert added.status_code == 201 and added.json()["token_number"] == 3, added.text
    assert catalog() == []
    resumed = c.post(path + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["created"] == 1, resumed.text
    [new_slot] = catalog()
    assert new_slot not in {first, second, third}
    assert c.get(group_path, headers=customer).json() == receipt
    assert c.get(BOOKINGS, headers=adjacent).json() == [added.json()]
    assert counts(c, owner) == (3, 1, 3)
