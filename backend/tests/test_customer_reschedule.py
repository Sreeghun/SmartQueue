"""Customer rescheduling against the isolated PostgreSQL scheduling fixture."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
SCHEDULE = "/api/v1/schedule"


def key(headers: dict[str, str]) -> dict[str, str]:
    return headers | {"Idempotency-Key": uuid4().hex}


def slot(c: TestClient, owner: dict[str, str], ids: dict[str, str], start: datetime) -> str:
    response = c.post(f"{SCHEDULE}/slots", headers=owner,
                      json=ids | {"starts_at": start.isoformat(), "published": True, "buffer_min": 0})
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def book(c: TestClient, customer: dict[str, str], slot_id: str) -> dict:
    response = c.post(f"{SCHEDULE}/bookings", headers=key(customer), json={"slot_id": slot_id})
    assert response.status_code == 201, response.text
    return dict(response.json())


def test_reschedule_preserves_old_booking_on_conflict_and_replays_once(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    foreign_owner, foreign_ids = setup(c)
    customer, outsider = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    old_slot, taken_slot, new_slot = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3))
    foreign_slot = slot(c, foreign_owner, foreign_ids, start)
    deadline = start + timedelta(hours=4)
    booked = c.post(f"{SCHEDULE}/bookings", headers=key(customer),
                    json={"slot_id": old_slot, "deadline": deadline.isoformat()})
    assert booked.status_code == 201, booked.text
    original = booked.json()
    book(c, outsider, taken_slot)
    path = f"{SCHEDULE}/bookings/{original['id']}/reschedule"
    body = {"slot_id": new_slot, "expected_version": original["version"]}
    assert c.post(path, headers=key(outsider), json=body).status_code == 404
    assert c.post(path, headers=key(customer), json=body | {"slot_id": foreign_slot}).status_code == 404
    assert c.post(path, headers=key(customer), json=body | {"expected_version": 2}).json()["code"] == "STALE_VERSION"
    assert c.post(path, headers=key(customer), json=body | {"slot_id": taken_slot}).json()["code"] == "SLOT_UNAVAILABLE"
    bad_deadline = body | {"deadline": (start + timedelta(hours=1)).isoformat()}
    assert c.post(path, headers=key(customer), json=bad_deadline).json()["code"] == "INVALID_DEADLINE"
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json() == [original]
    assert c.post(f"{SCHEDULE}/bookings", headers=key(outsider), json={"slot_id": old_slot}).status_code == 409

    headers = key(customer)
    invalid_consent = c.post(path, headers=headers, json=body | {"accept_risk": "true"})
    assert invalid_consent.status_code == 422, invalid_consent.text
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json() == [original]
    moved = c.post(path, headers=headers, json=body)
    assert moved.status_code == 201, moved.text
    new = moved.json()
    assert new["slot"]["id"] == new_slot
    assert datetime.fromisoformat(new["deadline"]) == deadline
    assert new["token_number"] != original["token_number"]
    assert c.post(path, headers=headers, json=body).json()["id"] == new["id"]
    assert c.post(path, headers=headers, json=body | {"accept_risk": True}).json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert c.post(path, headers=headers, json=body | {"deadline": None}).json()["code"] == "IDEMPOTENCY_CONFLICT"
    mine = {b["id"]: b for b in c.get(f"{SCHEDULE}/bookings", headers=customer).json()}
    assert set(mine) == {original["id"], new["id"]}
    assert mine[original["id"]]["status"] == "cancelled"
    assert mine[original["id"]]["slot"]["starts_at"] == original["slot"]["starts_at"]
    assert mine[new["id"]]["status"] == "confirmed"
    events = c.get(f"{SCHEDULE}/events", headers=owner).json()["events"]
    assert [row["action"] for row in events if row["action"].startswith("rescheduled_")] == [
        "rescheduled_from", "rescheduled_to",
    ]


def test_concurrent_moves_cannot_create_two_replacements(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    old_slot, first, second = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3))
    original = book(c, customer, old_slot)
    path = f"{SCHEDULE}/bookings/{original['id']}/reschedule"

    def attempt(slot_id: str) -> int:
        return c.post(path, headers=key(customer), json={
            "slot_id": slot_id, "expected_version": original["version"],
        }).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(attempt, (first, second))) == [201, 409]
    mine = c.get(f"{SCHEDULE}/bookings", headers=customer).json()
    assert sorted(row["status"] for row in mine) == ["cancelled", "confirmed"]


def test_customer_move_rechecks_business_local_closure_and_retries_after_reopen(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone=zone.key)
    customer = login(c)
    target_day = datetime.now(zone).date() + timedelta(days=3)
    target_time = datetime.combine(target_day, time(0, 45), zone)
    assert target_time.astimezone(UTC).date() == target_day - timedelta(days=1)
    original_slot = slot(c, owner, ids, target_time - timedelta(hours=3))
    replacement_slot = slot(c, owner, ids, target_time)
    original = book(c, customer, original_slot)
    bookings = f"{SCHEDULE}/bookings"
    path = f"{bookings}/{original['id']}/reschedule"
    payload = {"slot_id": replacement_slot, "expected_version": original["version"]}
    request_key = key(customer)
    closures = f"{SCHEDULE}/appointment-closures"
    assert c.put(closures, headers=owner, json={"day": target_day.isoformat()}).status_code == 200

    for _ in range(2):
        refused = c.post(path, headers=request_key, json=payload)
        assert refused.status_code == 409 and refused.json()["code"] == "SLOT_UNAVAILABLE", refused.text
        assert c.get(bookings, headers=customer).json() == [original]
    assert c.delete(f"{closures}/{target_day}", headers=owner).status_code == 200

    accepted = c.post(path, headers=request_key, json=payload)
    assert accepted.status_code == 201, accepted.text
    new = accepted.json()
    assert new["slot"]["id"] == replacement_slot
    assert datetime.fromisoformat(new["slot"]["starts_at"]) == target_time
    assert c.post(path, headers=request_key, json=payload).json() == new
    assert {b["id"]: b["status"] for b in c.get(bookings, headers=customer).json()} == {
        original["id"]: "cancelled",
        new["id"]: "confirmed",
    }


def test_customer_move_preserves_original_until_waitlist_customer_declines_target(
    schedule_client: TestClient,
) -> None:
    from test_appointment_offers import OFFERS, _issue, _join

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer, waiting = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    original_slot, target_slot = [slot(c, owner, ids, start + timedelta(hours=i)) for i in range(2)]
    original = book(c, customer, original_slot)
    _join(c, waiting, ids, start + timedelta(hours=1))
    issued = _issue(c, owner, target_slot)
    assert issued.status_code == 201, issued.text
    offer = issued.json()
    bookings = f"{SCHEDULE}/bookings"
    reschedule_path = f"{bookings}/{original['id']}/reschedule"
    headers = key(customer)
    payload = {"slot_id": target_slot, "expected_version": original["version"]}

    refused = c.post(reschedule_path, headers=headers, json=payload)
    assert refused.status_code == 409 and refused.json()["code"] == "SLOT_UNAVAILABLE", refused.text
    assert c.get(bookings, headers=customer).json() == [original]
    assert c.get(OFFERS, headers=waiting).json() == {"items": [offer]}
    assert c.get(bookings, headers=waiting).json() == []

    declined = c.patch(f"{OFFERS}/{offer['id']}/decline", headers=waiting,
                       json={"expected_version": offer["version"]})
    assert declined.status_code == 200 and declined.json()["status"] == "declined", declined.text
    assert c.get(bookings, headers=customer).json() == [original]

    moved = c.post(reschedule_path, headers=headers, json=payload)
    assert moved.status_code == 201, moved.text
    replacement = moved.json()
    assert replacement["slot"]["id"] == target_slot
    assert replacement["token_number"] == original["token_number"] + 1
    replay = c.post(reschedule_path, headers=headers, json=payload)
    assert replay.status_code == 201 and replay.json() == replacement
    assert c.get(OFFERS, headers=waiting).json() == {"items": [declined.json()]}
    assert c.get(bookings, headers=waiting).json() == []
    mine = {booking["id"]: booking for booking in c.get(bookings, headers=customer).json()}
    assert set(mine) == {original["id"], replacement["id"]}
    assert mine[original["id"]] == original | {
        "status": "cancelled", "version": original["version"] + 1,
        "slot": original["slot"] | {"available": True},
    }
    assert mine[replacement["id"]] == replacement


def test_kolkata_move_to_explicit_professional_preserves_other_days_waitlist_order(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_slot_assignments import professional

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, primary = setup(c, timezone=zone.key)
    customer, original_day_waiting, following_day_waiting = (login(c) for _ in range(3))
    alternate = primary | professional(c, owner, "Alternate synthetic doctor")
    day = datetime.now(zone).date() + timedelta(days=3)
    next_start = datetime.combine(day, time(0, 45), zone)
    prior_start = next_start - timedelta(hours=2)
    assert prior_start.date() != next_start.date()
    assert prior_start.astimezone(UTC).date() == next_start.astimezone(UTC).date()
    original_slot = slot(c, owner, primary, prior_start)
    held_slot = slot(c, owner, primary, next_start)
    alternate_slot = slot(c, owner, alternate, next_start)
    original = book(c, customer, original_slot)
    _join(c, original_day_waiting, primary, prior_start)
    _join(c, following_day_waiting, primary, next_start)
    offered = _issue(c, owner, held_slot)
    assert offered.status_code == 201, offered.text
    hold = offered.json()
    assert c.get(OFFERS, headers=following_day_waiting).json() == {"items": [hold]}
    assert c.get(OFFERS, headers=original_day_waiting).json() == {"items": []}

    bookings = SCHEDULE + "/bookings"
    action = f"{bookings}/{original['id']}/reschedule"
    body = {"expected_version": original["version"]}
    refused = c.post(action, headers=key(customer), json=body | {"slot_id": held_slot})
    assert (refused.status_code, refused.json()["code"]) == (409, "SLOT_UNAVAILABLE"), refused.text
    assert c.get(bookings, headers=customer).json() == [original]

    choice = body | {"slot_id": alternate_slot}
    headers = key(customer)
    moved = c.post(action, headers=headers, json=choice)
    assert moved.status_code == 201, moved.text
    receipt = moved.json()
    assert receipt["slot"]["id"] == alternate_slot
    assert receipt["slot"]["professional_id"] == alternate["professional_id"]
    assert datetime.fromisoformat(receipt["slot"]["starts_at"]).astimezone(zone).date() == day
    assert c.post(action, headers=headers, json=choice).json() == receipt
    assert c.get(OFFERS, headers=following_day_waiting).json() == {"items": [hold]}

    released = _issue(c, owner, original_slot)
    assert released.status_code == 201, released.text
    assert c.get(OFFERS, headers=original_day_waiting).json() == {"items": [released.json()]}
    for actor, offer in ((original_day_waiting, released.json()), (following_day_waiting, hold)):
        assert c.get(bookings, headers=actor).json() == []
        accepted = c.post(f"{OFFERS}/{offer['id']}/accept", headers=key(actor),
                          json={"expected_version": offer["version"]})
        assert accepted.status_code == 201, accepted.text
        assert accepted.json()["slot"]["id"] == offer["slot_id"]

    history = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    assert set(history) == {original["id"], receipt["id"]}
    assert history[original["id"]]["status"] == "cancelled"
    assert history[receipt["id"]] == receipt


def test_equipped_move_rechecks_finish_by_and_requires_fresh_consent(schedule_client: TestClient, monkeypatch) -> None:
    from app import schedule_api
    from test_appointment_recovery import _slot
    from test_locations import _branch, _resource
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, earlier_customer = login(c), login(c)
    branch = _branch(c, owner, "Synthetic appointment branch")
    machine = _resource(c, owner, branch["id"], "Treatment machine")
    equipped = fields | {"branch_id": branch["id"], "resource_id": machine["id"]}
    independent = fields | professional(c, owner, "Independent clinician")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    first = book(c, earlier_customer, str(_slot(c, owner, equipped, start)))
    candidate = str(_slot(c, owner, equipped, start + timedelta(hours=1), buffer=10))
    original_slot = slot(c, owner, independent, start + timedelta(hours=1, minutes=45))
    deadline = start + timedelta(hours=2, minutes=15)
    bookings = SCHEDULE + "/bookings"
    booked = c.post(bookings, headers=key(customer), json={"slot_id": original_slot, "deadline": deadline.isoformat()})
    assert booked.status_code == 201, booked.text
    original = booked.json()

    class Clock(datetime):
        stamp = start

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    reception = f"{SCHEDULE}/reception-bookings/{first['id']}"
    checked = c.patch(reception, headers=owner, json={"action": "check_in", "expected_version": first["version"]})
    assert checked.status_code == 200, checked.text
    serving = c.patch(reception, headers=owner, json={"action": "start", "expected_version": checked.json()["version"]})
    assert serving.status_code == 200, serving.text
    Clock.stamp += timedelta(minutes=20)
    extended = c.patch(reception, headers=owner, json={
        "action": "extend", "expected_version": serving.json()["version"], "remaining_min": 90,
    })
    assert extended.status_code == 200 and extended.json()["status"] == "serving", extended.text

    path = f"{bookings}/{original['id']}/reschedule"
    headers = key(customer)
    choice = {"slot_id": candidate, "expected_version": original["version"]}
    refused = c.post(path, headers=headers, json=choice)
    assert (refused.status_code, refused.json()["code"]) == (409, "DEADLINE_RISK"), refused.text
    assert c.get(bookings, headers=customer).json() == [original]

    consenting = choice | {"accept_risk": True}
    moved = c.post(path, headers=headers, json=consenting)
    assert moved.status_code == 201, moved.text
    receipt = moved.json()
    assert receipt["slot"]["id"] == candidate and receipt["slot"]["branch_name"] == branch["name"]
    assert receipt["token_number"] == original["token_number"] + 1
    assert receipt["risk"] == "at_risk" and datetime.fromisoformat(receipt["deadline"]) == deadline
    assert datetime.fromisoformat(receipt["slot"]["upper_finish"]) > deadline
    assert c.post(path, headers=headers, json=consenting).json() == receipt
    history = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    assert set(history) == {original["id"], receipt["id"]}
    assert history[original["id"]]["status"] == "cancelled" and history[receipt["id"]] == receipt
    [active] = c.get(bookings, headers=earlier_customer).json()
    assert (active["id"], active["status"], active["version"], active["actual_start"]) == (
        first["id"], "serving", extended.json()["version"], extended.json()["actual_start"],
    )


def test_branch_move_respects_other_business_booking_and_exact_nonoverlap(schedule_client: TestClient) -> None:
    from test_locations import _branch, _resource

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    neighbor_owner, neighbor_fields = setup(c, timezone="UTC")
    mover, unrelated = login(c), login(c)
    east, west = [_branch(c, owner, name) for name in ("First branch", "Equipped branch")]
    equipment = _resource(c, owner, west["id"], "West scanner")
    equipped = fields | {"branch_id": west["id"], "resource_id": equipment["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    origin = slot(c, owner, fields | {"branch_id": east["id"]}, start)
    competing = slot(c, neighbor_owner, neighbor_fields, start + timedelta(hours=1, minutes=10))
    too_early = slot(c, owner, equipped, start + timedelta(hours=1))
    exact_end = slot(c, owner, equipped, start + timedelta(hours=1, minutes=40))
    original = book(c, mover, origin)
    adjacent = book(c, mover, competing)
    bookings = SCHEDULE + "/bookings"
    action = f"{bookings}/{original['id']}/reschedule"
    version = {"expected_version": original["version"]}
    refused = c.post(action, headers=key(mover), json=version | {"slot_id": too_early})
    assert (refused.status_code, refused.json()["code"]) == (409, "CUSTOMER_OVERLAP"), refused.text
    assert {row["id"]: row for row in c.get(bookings, headers=mover).json()} == {
        original["id"]: original, adjacent["id"]: adjacent,
    }

    # The slot stays available to an unrelated customer; the conflict is
    # specific to the attendee's separate confirmed appointment.
    independent = book(c, unrelated, too_early)
    payload = version | {"slot_id": exact_end}
    headers = key(mover)
    moved = c.post(action, headers=headers, json=payload)
    assert moved.status_code == 201, moved.text
    receipt = moved.json()
    assert receipt["slot"]["id"] == exact_end and receipt["slot"]["branch_name"] == west["name"]
    assert datetime.fromisoformat(receipt["slot"]["starts_at"]) == datetime.fromisoformat(adjacent["slot"]["ends_at"])
    assert receipt["token_number"] == independent["token_number"] + 1
    replay = c.post(action, headers=headers, json=payload)
    assert replay.status_code == 201 and replay.json() == receipt, replay.text
    history = {row["id"]: row for row in c.get(bookings, headers=mover).json()}
    assert set(history) == {original["id"], adjacent["id"], receipt["id"]}
    assert history[original["id"]]["status"] == "cancelled"
    assert history[adjacent["id"]] == adjacent and history[receipt["id"]] == receipt
    assert c.get(bookings, headers=unrelated).json() == [independent]


def test_customer_explicitly_moves_from_branch_holiday_before_original_capacity_returns(schedule_client: TestClient) -> None:
    from test_locations import _branch
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="Asia/Kolkata")
    customer, neighboring = login(c), login(c)
    east, west = [_branch(c, owner, label) for label in ("Holiday branch", "Open branch")]
    east_provider = fields | {"branch_id": east["id"]}
    west_provider = fields | professional(c, owner, "Independent holiday cover") | {"branch_id": west["id"]}
    zone = ZoneInfo("Asia/Kolkata")
    day = datetime.now(zone).date() + timedelta(days=2)
    start = datetime.combine(day, time(0, 15), zone)
    initial = slot(c, owner, east_provider, start)
    unavailable = slot(c, owner, east_provider, start + timedelta(hours=1))
    cover = slot(c, owner, west_provider, start + timedelta(hours=1))
    neighbor_slot = slot(c, owner, west_provider, start + timedelta(hours=2))
    original = book(c, customer, initial)
    retained = book(c, neighboring, neighbor_slot)
    bookings = SCHEDULE + "/bookings"

    def catalog() -> set[str]:
        response = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day.isoformat()})
        assert response.status_code == 200, response.text
        return {row["id"] for row in response.json()}

    assert catalog() == {unavailable, cover}
    incident = f"{SCHEDULE}/disruptions/{uuid4()}"
    midnight = datetime.combine(day, time.min, zone)
    reported = c.put(incident, headers=owner, json={
        "cause": "branch_closure", "branch_id": east["id"], "blocks_appointments": True,
        "start_at": midnight.isoformat(), "end_at": (midnight + timedelta(days=1)).isoformat(),
    })
    assert reported.status_code == 200, reported.text
    assert catalog() == {cover}
    path = f"{bookings}/{original['id']}/reschedule"
    payload = {"expected_version": original["version"]}
    rejected = c.post(path, headers=key(customer), json=payload | {"slot_id": unavailable})
    assert (rejected.status_code, rejected.json()["code"]) == (409, "SLOT_UNAVAILABLE"), rejected.text
    assert c.get(bookings, headers=customer).json() == [original]

    headers = key(customer)
    choice = payload | {"slot_id": cover}
    moved = c.post(path, headers=headers, json=choice)
    assert moved.status_code == 201 and moved.json()["slot"]["branch_name"] == west["name"], moved.text
    assert moved.json()["token_number"] == retained["token_number"] + 1
    assert catalog() == set()
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    assert catalog() == {initial, unavailable}
    assert c.post(path, headers=headers, json=choice).json() == moved.json()
    history = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    assert set(history) == {original["id"], moved.json()["id"]}
    assert history[original["id"]]["status"] == "cancelled"
    assert history[moved.json()["id"]] == moved.json()
    assert c.get(bookings, headers=neighboring).json() == [retained]


def test_customer_keeps_start_time_when_explicitly_moving_to_independent_equipment(schedule_client: TestClient) -> None:
    from test_locations import _branch, _resource
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, neighbor = login(c), login(c)
    branch = _branch(c, owner, "Two-room clinic")
    primary, backup = [_resource(c, owner, branch["id"], name) for name in ("Primary room", "Independent room")]
    first = fields | {"branch_id": branch["id"], "resource_id": primary["id"]}
    second = fields | professional(c, owner, "Synthetic alternate clinician") | {
        "branch_id": branch["id"], "resource_id": backup["id"],
    }
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    origin = slot(c, owner, first, at)
    conflicting = slot(c, owner, first, at + timedelta(minutes=30))
    alternate = slot(c, owner, second, at)
    original = book(c, customer, origin)
    kept = book(c, neighbor, slot(c, owner, second, at + timedelta(hours=1)))
    incident = f"{SCHEDULE}/disruptions/{uuid4()}"
    reported = c.put(incident, headers=owner, json={
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": primary["id"],
        "blocks_appointments": True, "start_at": at.isoformat(), "end_at": (at + timedelta(hours=1)).isoformat(),
    })
    assert reported.status_code == 200, reported.text
    bookings = SCHEDULE + "/bookings"
    endpoint = f"{bookings}/{original['id']}/reschedule"
    choice = {"expected_version": original["version"]}
    refused = c.post(endpoint, headers=key(customer), json=choice | {"slot_id": conflicting})
    assert (refused.status_code, refused.json()["code"]) == (409, "SLOT_UNAVAILABLE"), refused.text
    assert c.get(bookings, headers=customer).json() == [original]

    headers = key(customer)
    exact = choice | {"slot_id": alternate}
    moved = c.post(endpoint, headers=headers, json=exact)
    assert moved.status_code == 201, moved.text
    result = moved.json()
    assert result["slot"]["id"] == alternate and result["slot"]["professional_id"] == second["professional_id"]
    assert result["slot"]["starts_at"] == original["slot"]["starts_at"]
    assert result["token_number"] == kept["token_number"] + 1
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    assert c.post(endpoint, headers=headers, json=exact).json() == result
    history = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    assert set(history) == {original["id"], result["id"]}
    assert history[original["id"]]["status"] == "cancelled" and history[result["id"]] == result
    assert c.get(bookings, headers=neighbor).json() == [kept]


def test_reopened_later_slot_requires_explicit_removal_of_existing_finish_by(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, neighbor = login(c), login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    later = start + timedelta(days=1)
    original_slot = slot(c, owner, fields, start)
    later_slot = slot(c, owner, fields, later)
    neighboring_slot = slot(c, owner, fields, later + timedelta(hours=1))
    bookings = SCHEDULE + "/bookings"
    deadline = start + timedelta(hours=1)
    booked = c.post(bookings, headers=key(customer), json={"slot_id": original_slot, "deadline": deadline.isoformat()})
    assert booked.status_code == 201, booked.text
    original = booked.json()
    kept = book(c, neighbor, neighboring_slot)
    closures = SCHEDULE + "/appointment-closures"
    assert c.put(closures, headers=owner, json={"day": later.date().isoformat()}).status_code == 200
    path = f"{bookings}/{original['id']}/reschedule"
    headers = key(customer)
    payload = {"slot_id": later_slot, "expected_version": original["version"]}
    blocked = c.post(path, headers=headers, json=payload | {"deadline": None})
    assert (blocked.status_code, blocked.json()["code"]) == (409, "SLOT_UNAVAILABLE"), blocked.text
    assert c.get(bookings, headers=customer).json() == [original]

    assert c.delete(f"{closures}/{later.date()}", headers=owner).status_code == 200
    still_invalid = c.post(path, headers=headers, json=payload | {"accept_risk": True})
    assert (still_invalid.status_code, still_invalid.json()["code"]) == (422, "INVALID_DEADLINE"), still_invalid.text
    assert c.get(bookings, headers=customer).json() == [original]
    cleared = payload | {"deadline": None}
    moved = c.post(path, headers=headers, json=cleared)
    assert moved.status_code == 201, moved.text
    new = moved.json()
    assert new["slot"]["id"] == later_slot and new["deadline"] is None
    assert new["token_number"] == kept["token_number"] + 1
    assert c.post(path, headers=headers, json=cleared).json() == new
    visits = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    assert visits[original["id"]]["status"] == "cancelled"
    assert datetime.fromisoformat(visits[original["id"]]["deadline"]) == deadline
    assert visits[new["id"]] == new and c.get(bookings, headers=neighbor).json() == [kept]


def test_explicit_reschedule_after_staff_returns_does_not_consume_another_offer(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, waiting, neighbor = (login(c) for _ in range(3))
    alternate = fields | professional(c, owner, "Synthetic independent clinician")
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    original_slot = slot(c, owner, fields, at)
    target = slot(c, owner, fields, at + timedelta(hours=1))
    held = slot(c, owner, alternate, at + timedelta(hours=1))
    neighboring = slot(c, owner, alternate, at + timedelta(hours=2))
    original = book(c, customer, original_slot)
    retained = book(c, neighbor, neighboring)
    _join(c, waiting, fields, at)
    issued = _issue(c, owner, held)
    assert issued.status_code == 201, issued.text
    offer = issued.json()
    incident = f"{SCHEDULE}/disruptions/{uuid4()}"
    report = c.put(incident, headers=owner, json={
        "cause": "staff_absence", "professional_id": fields["professional_id"], "blocks_appointments": True,
        "start_at": (at + timedelta(hours=1)).isoformat(), "end_at": (at + timedelta(hours=2)).isoformat(),
    })
    assert report.status_code == 200, report.text
    bookings = SCHEDULE + "/bookings"
    action = f"{bookings}/{original['id']}/reschedule"
    headers = key(customer)
    selection = {"slot_id": target, "expected_version": original["version"]}
    denied = c.post(action, headers=headers, json=selection)
    assert (denied.status_code, denied.json()["code"]) == (409, "SLOT_UNAVAILABLE"), denied.text
    assert c.get(bookings, headers=customer).json() == [original]
    assert c.get(OFFERS, headers=waiting).json() == {"items": [offer]}

    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    assert c.get(bookings, headers=customer).json() == [original]
    saved = c.post(action, headers=headers, json=selection)
    assert saved.status_code == 201 and saved.json()["slot"]["id"] == target, saved.text
    assert saved.json()["token_number"] == retained["token_number"] + 1
    assert c.post(action, headers=headers, json=selection).json() == saved.json()
    assert c.get(OFFERS, headers=waiting).json() == {"items": [offer]}
    assert c.get(bookings, headers=waiting).json() == []
    accepted = c.post(f"{OFFERS}/{offer['id']}/accept", headers=key(waiting), json={"expected_version": offer["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == held, accepted.text
    assert c.get(bookings, headers=neighbor).json() == [retained]
