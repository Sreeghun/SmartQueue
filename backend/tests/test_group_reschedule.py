"""Whole-group rescheduling acceptance on a disposable PostgreSQL database."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import ScheduleBooking, ScheduleCallReceipt, ScheduleEvent
from test_appointment_offers import _slot
from test_appointment_recovery import _branch, _resource
from test_booking_groups import GROUPS, PROFILES, counts, dependent, items
from test_customer_reschedule import key, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_schedule_disruptions import PATH, window

schedule_client = schedule_fixture


def group(c: TestClient, customer: dict[str, str], base: list[str], **options: object) -> dict:
    result = c.post(GROUPS, headers=key(customer), json=items(*base) | options)
    assert result.status_code == 201, result.text
    return result.json()


def move(receipt: dict, targets: list[str], **options: object) -> dict:
    return {"items": [
        {"booking_id": member["id"], "expected_version": member["version"], "slot_id": target}
        for member, target in zip(receipt["items"], targets, strict=True)
    ]} | options


def test_atomic_move_preserves_deadline_and_private_attendee_and_replays(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, outsider = login(c), login(c)
    profile = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=3)
    a, b, x, y = [slot(c, owner, ids, start + timedelta(hours=hour)) for hour in range(4)]
    body = items(a, b) | {"deadline": (start + timedelta(hours=5)).isoformat()}
    body["items"][1]["dependent_id"] = profile["id"]
    create_headers = key(customer)
    made = c.post(GROUPS, headers=create_headers, json=body)
    assert made.status_code == 201, made.text
    original = made.json()
    path = f"{GROUPS}/{original['id']}"
    headers = key(customer)
    payload = move(original, [x, y])
    assert c.post(f"{path}/reschedule", headers=key(outsider), json=payload).status_code == 404
    assert c.post(f"{path}/reschedule", headers=key(owner), json=payload).status_code == 404
    # A credential minted for an old appointment must not survive the move, even at rest.
    with Session(c.app.state.engine) as db:
        old = db.get(ScheduleBooking, UUID(original["items"][0]["id"]))
        assert old is not None
        old.check_in_digest, old.check_in_expires_at, old.check_in_version = "a" * 64, start, 1
        db.commit()
    result = c.post(f"{path}/reschedule", headers=headers, json=payload)
    assert result.status_code == 201, result.text
    assert result.headers["Cache-Control"] == "no-store"
    moved = result.json()
    assert moved["id"] == original["id"] and moved["deadline"] == original["deadline"]
    assert [member["slot"]["id"] for member in moved["items"]] == [x, y]
    assert moved["items"][1]["dependent"] == profile
    assert counts(c, owner) == (4, 1, 4)
    assert c.post(f"{path}/reschedule", headers=headers,
                  json={"items": payload["items"][::-1]}).json() == moved
    assert c.post(f"{path}/reschedule", headers=headers,
                  json=payload | {"accept_risk": True}).json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert c.post(GROUPS, headers=create_headers, json=body).json() == original
    assert [member["id"] for member in c.get(path, headers=customer).json()["items"]] == [
        member["id"] for member in moved["items"]
    ]
    with Session(c.app.state.engine) as db:
        old = db.get(ScheduleBooking, UUID(original["items"][0]["id"]))
        assert old is not None and old.status == "cancelled" and old.version == 2 and old.group_id is None
        assert old.check_in_digest is old.check_in_expires_at is old.check_in_version is None
        receipt = db.scalar(select(ScheduleCallReceipt).where(
            ScheduleCallReceipt.tenant_id == UUID(owner["X-Tenant-ID"])))
        assert receipt is not None and profile["name"] not in str(receipt.response)


def test_conflicts_leave_every_original_and_token_intact(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other_owner, other_ids = setup(c)
    customer, borrower = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    a, b, x, y = [slot(c, owner, ids, start + timedelta(hours=hour)) for hour in range(4)]
    foreign = slot(c, other_owner, other_ids, start)
    original = group(c, customer, [a, b])
    path = f"{GROUPS}/{original['id']}"
    headers = key(customer)
    booked = c.post("/api/v1/schedule/bookings", headers=key(borrower), json={"slot_id": y})
    assert booked.status_code == 201, booked.text
    stale = move(original, [x, y])
    stale["items"][1]["expected_version"] += 1
    for payload, status, code in [
        (stale, 409, "STALE_VERSION"),
        (move(original, [x, foreign]), 404, "RESOURCE_NOT_FOUND"),
        (move(original, [x, x]), 422, "INVALID_REPLACEMENT"),
        (move(original, [x, y]), 409, "SLOT_UNAVAILABLE"),
    ]:
        response = c.post(f"{path}/reschedule", headers=headers, json=payload)
        assert response.status_code == status and response.json()["code"] == code, response.text
        assert counts(c, owner) == (3, 1, 3)
        assert [(m["id"], m["status"], m["version"]) for m in c.get(path, headers=customer).json()["items"]] == [
            (m["id"], "confirmed", m["version"]) for m in original["items"]
        ]
    with Session(c.app.state.engine) as db:
        assert db.scalar(select(ScheduleCallReceipt).where(
            ScheduleCallReceipt.tenant_id == UUID(owner["X-Tenant-ID"]))) is None


def test_racing_group_moves_commit_once(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    slots = [slot(c, owner, ids, start + timedelta(hours=hour)) for hour in range(6)]
    original = group(c, customer, slots[:2])
    path = f"{GROUPS}/{original['id']}/reschedule"

    def submit(targets: list[str]) -> tuple[int, dict]:
        response = c.post(path, headers=key(customer), json=move(original, targets))
        return response.status_code, response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, [slots[2:4], slots[4:]]))
    assert sorted(status for status, _ in results) == [201, 409], results
    assert next(body for status, body in results if status == 409)["code"] == "STALE_GROUP_MEMBERSHIP"
    assert counts(c, owner) == (4, 1, 4)



def test_racing_cancel_and_move_cannot_both_succeed(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    slots = [slot(c, owner, ids, start + timedelta(hours=hour)) for hour in range(4)]
    original = group(c, customer, slots[:2])
    path = f"{GROUPS}/{original['id']}"
    moves = move(original, slots[2:])
    cancellation = {"members": [{k: v for k, v in member.items() if k != "slot_id"} for member in moves["items"]]}
    with ThreadPoolExecutor(max_workers=2) as pool:
        moving = pool.submit(c.post, f"{path}/reschedule", headers=key(customer), json=moves)
        cancelling = pool.submit(c.post, f"{path}/cancel", headers=customer, json=cancellation)
        move_status, cancel_status = moving.result().status_code, cancelling.result().status_code
    assert (move_status, cancel_status) in {(201, 409), (409, 200)}
    assert counts(c, owner) == ((4, 1, 4) if move_status == 201 else (2, 1, 2))
    current = c.get(path, headers=customer).json()
    assert {m["status"] for m in current["items"]} == ({"confirmed"} if move_status == 201 else {"cancelled"})



def test_preview_reports_server_risk_without_changes_or_token_consumption(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, outsider = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    a, b, x, y = [slot(c, owner, ids, start + timedelta(hours=hour)) for hour in range(4)]
    deadline = start + timedelta(hours=3, minutes=10)
    original = group(c, customer, [a, b], deadline=deadline.isoformat())
    path = f"{GROUPS}/{original['id']}/reschedule"
    payload = move(original, [x, y])
    quote = c.post(f"{path}/preview", headers=customer, json=payload)
    assert quote.status_code == 200, quote.text
    assert quote.headers["Cache-Control"] == "no-store"
    preview = quote.json()
    assert preview["requires_risk_acceptance"] is True and preview["risk"] == "at_risk"
    assert [member["booking_id"] for member in preview["members"]] == [m["id"] for m in original["items"]]
    assert [member["risk"] for member in preview["members"]] == ["on_track", "at_risk"]
    assert [member["slot_id"] for member in preview["members"]] == [x, y]
    assert c.post(f"{path}/preview", headers=outsider, json=payload).status_code == 404
    declined = c.post(path, headers=key(customer), json=payload)
    assert declined.status_code == 409 and declined.json()["code"] == "DEADLINE_RISK"
    assert counts(c, owner) == (2, 1, 2)
    with Session(c.app.state.engine) as db:
        events = db.scalar(select(func.count()).select_from(ScheduleEvent).where(
            ScheduleEvent.tenant_id == UUID(owner["X-Tenant-ID"])))
        assert events == 2
        for member in original["items"]:
            row = db.get(ScheduleBooking, UUID(member["id"]))
            assert row is not None and row.status == "confirmed" and row.version == 1
            assert row.group_id == UUID(original["id"])
    accepted = c.post(path, headers=key(customer), json=payload | {"accept_risk": True})
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["risk"] == preview["risk"]
    assert counts(c, owner) == (4, 1, 4)


def test_change_and_clear_group_deadline_without_rewriting_checkout_receipt(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = (datetime.now(UTC) + timedelta(days=3)).replace(second=0, microsecond=0)
    a, b, x, y, u, v = [slot(c, owner, ids, start + timedelta(hours=i)) for i in range(6)]
    initial = items(a, b) | {"deadline": (start + timedelta(hours=2)).isoformat()}
    headers = key(customer)
    checked_out = c.post(GROUPS, headers=headers, json=initial)
    assert checked_out.status_code == 201, checked_out.text
    original = checked_out.json()
    path = f"{GROUPS}/{original['id']}"
    new_deadline = start + timedelta(hours=3, minutes=20)
    change = move(original, [x, y], deadline=new_deadline.isoformat())
    # The old deadline could not follow these replacement times.
    assert c.post(f"{path}/reschedule/preview", headers=customer, json=move(original, [x, y])).json()[
        "code"] == "INVALID_DEADLINE"
    quote = c.post(f"{path}/reschedule/preview", headers=customer, json=change)
    assert quote.status_code == 200, quote.text
    assert quote.json()["requires_risk_acceptance"]
    assert datetime.fromisoformat(quote.json()["deadline"]) == new_deadline
    assert all(datetime.fromisoformat(m["deadline"]) == new_deadline for m in quote.json()["members"])
    assert c.get(path, headers=customer).json()["deadline"] == original["deadline"]
    move_headers = key(customer)
    assert c.post(f"{path}/reschedule", headers=move_headers, json=change).json()["code"] == "DEADLINE_RISK"
    confirmed = change | {"accept_risk": True}
    moved = c.post(f"{path}/reschedule", headers=move_headers, json=confirmed)
    assert moved.status_code == 201, moved.text
    assert c.post(f"{path}/reschedule", headers=move_headers, json=confirmed).json() == moved.json()
    assert c.post(f"{path}/reschedule", headers=move_headers, json=confirmed | {"deadline": None}).json()[
        "code"] == "IDEMPOTENCY_CONFLICT"
    refreshed = c.get(path, headers=customer).json()
    assert refreshed["deadline"] == moved.json()["deadline"]
    assert all(m["deadline"] == refreshed["deadline"] for m in refreshed["items"])
    remove = c.post(f"{path}/reschedule", headers=key(customer), json=move(refreshed, [u, v], deadline=None))
    assert remove.status_code == 201, remove.text
    assert remove.json()["deadline"] is None
    receipt = c.get(path, headers=customer).json()
    assert receipt["deadline"] is None and all(m["deadline"] is None for m in receipt["items"])
    assert c.post(GROUPS, headers=headers, json=initial).json() == original


def test_archived_dependent_invalidates_review_without_stranding_original_group(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, other_customer = login(c), login(c)
    profile = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=2)
    a, b, x, y = [slot(c, owner, ids, start + timedelta(hours=hour)) for hour in range(4)]
    body = items(a, b)
    body["items"][1]["dependent_id"] = profile["id"]
    created = c.post(GROUPS, headers=key(customer), json=body)
    assert created.status_code == 201, created.text
    original = created.json()
    base = f"{GROUPS}/{original['id']}"
    payload, headers = move(original, [x, y]), key(customer)

    quote = c.post(f"{base}/reschedule/preview", headers=customer, json=payload)
    assert quote.status_code == 200, quote.text
    assert [member["slot_id"] for member in quote.json()["members"]] == [x, y]
    assert c.delete(f"{PROFILES}/{profile['id']}", headers=customer).status_code == 204

    for path, auth in (
        (f"{base}/reschedule/preview", customer),
        (f"{base}/reschedule", headers),
        (f"{base}/reschedule", headers),
    ):
        response = c.post(path, headers=auth, json=payload)
        assert response.status_code == 404 and response.json()["code"] == "RESOURCE_NOT_FOUND", response.text
        assert c.get(base, headers=customer).json() == original
        assert counts(c, owner) == (2, 1, 2)

    # Neither replacement was held by the preview or the rejected writes.
    for target in (x, y):
        result = c.post("/api/v1/schedule/bookings", headers=key(other_customer), json={"slot_id": target})
        assert result.status_code == 201, result.text

    # Archival is not itself cancellation; the customer may still cancel explicitly.
    cancellation = {"members": [
        {"booking_id": member["id"], "expected_version": member["version"]} for member in original["items"]
    ]}
    result = c.post(f"{base}/cancel", headers=customer, json=cancellation)
    assert result.status_code == 200 and result.json()["items"] == [
        {"id": member["id"], "version": member["version"] + 1, "status": "cancelled"} for member in original["items"]
    ], result.text


def test_equipment_disruption_after_group_preview_preserves_every_original(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    branch = _branch(c, owner, "Synthetic group branch")
    machine = _resource(c, owner, branch["id"], "Synthetic equipment")
    scope = ids | {"branch_id": branch["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    originals = [_slot(c, owner, scope, start + timedelta(hours=h)) for h in (0, 1)]
    first = _slot(c, owner, scope, start + timedelta(hours=2))
    second_start = start + timedelta(hours=3)
    second = _slot(c, owner, scope | {"resource_id": machine["id"]}, second_start)
    original = group(c, customer, originals)
    path = f"{GROUPS}/{original['id']}"
    payload, headers = move(original, [first, second]), key(customer)
    preview = c.post(path + "/reschedule/preview", headers=customer, json=payload)
    assert preview.status_code == 200, preview.text
    assert [member["slot_id"] for member in preview.json()["members"]] == [first, second]

    incident = f"{PATH}/{uuid4()}"
    created = c.put(incident, headers=owner, json={
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": machine["id"],
        "blocks_appointments": True, **window(second_start, second_start + timedelta(hours=1)),
    })
    assert created.status_code == 200, created.text
    refused = c.post(path + "/reschedule", headers=headers, json=payload)
    assert refused.status_code == 409 and refused.json()["code"] == "SLOT_UNAVAILABLE", refused.text
    assert c.get(path, headers=customer).json() == original
    assert counts(c, owner) == (2, 1, 2)

    available = c.get("/api/v1/schedule/catalog", params={
        "tenant_id": owner["X-Tenant-ID"], "day": start.date().isoformat(),
    })
    assert available.status_code == 200, available.text
    visible = {row["id"] for row in available.json()}
    assert first in visible and second not in visible

    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    committed = c.post(path + "/reschedule", headers=headers, json=payload)
    assert committed.status_code == 201, committed.text
    assert [item["slot"]["id"] for item in committed.json()["items"]] == [first, second]
    assert c.post(path + "/reschedule", headers=headers, json=payload).json() == committed.json()
    assert counts(c, owner) == (4, 1, 4)


def test_archive_racing_reviewed_mixed_group_move_keeps_one_complete_group(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, neighbor = login(c), login(c)
    profile = dependent(c, customer)
    start = datetime.now(UTC) + timedelta(days=3)
    a, b, x, y = [slot(c, owner, ids, start + timedelta(hours=i)) for i in range(4)]
    body = items(a, b)
    body["items"][1]["dependent_id"] = profile["id"]
    create_headers = key(customer)
    made = c.post(GROUPS, headers=create_headers, json=body)
    assert made.status_code == 201, made.text
    original = made.json()
    group_path = f"{GROUPS}/{original['id']}"
    move_path = group_path + "/reschedule"
    payload, move_headers = move(original, [x, y]), key(customer)
    preview = c.post(move_path + "/preview", headers=customer, json=payload)
    assert preview.status_code == 200, preview.text
    assert [m["slot_id"] for m in preview.json()["members"]] == [x, y]

    together = Barrier(2)

    def archive():
        together.wait(timeout=10)
        return c.delete(f"{PROFILES}/{profile['id']}", headers=customer)

    def reschedule():
        together.wait(timeout=10)
        return c.post(move_path, headers=move_headers, json=payload)

    with ThreadPoolExecutor(max_workers=2) as pool:
        archiving, moving = pool.submit(archive), pool.submit(reschedule)
        assert archiving.result(timeout=20).status_code == 204
        result = moving.result(timeout=20)

    assert c.get(PROFILES, headers=customer).json() == {"items": []}
    retry = c.post(move_path, headers=move_headers, json=payload)
    assert c.post(GROUPS, headers=create_headers, json=body).json() == original
    if result.status_code == 201:
        current = result.json()
        assert current["id"] == original["id"] and current["items"][1]["dependent"] == profile
        assert [member["slot"]["id"] for member in current["items"]] == [x, y]
        assert retry.status_code == 201 and retry.json() == current
        assert counts(c, owner) == (4, 1, 4)
        released = [a, b]
    else:
        assert result.status_code == retry.status_code == 404, result.text
        assert result.json()["code"] == retry.json()["code"] == "RESOURCE_NOT_FOUND"
        current = original
        assert counts(c, owner) == (2, 1, 2)
        released = [x, y]

    live = c.get(group_path, headers=customer)
    assert live.status_code == 200, live.text
    assert [(m["id"], m["status"], m["slot"]["id"], m["version"], m.get("dependent")) for m in live.json()["items"]] == [
        (m["id"], "confirmed", m["slot"]["id"], m["version"], m.get("dependent")) for m in current["items"]
    ]
    for target in released:
        fresh = c.post("/api/v1/schedule/bookings", headers=key(neighbor), json={"slot_id": target})
        assert fresh.status_code == 201, fresh.text


def test_group_move_is_atomic_when_one_equipped_service_temporarily_goes_walk_in_only(
    schedule_client: TestClient,
) -> None:
    from test_slot_assignments import professional

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    branch = _branch(c, owner, "Synthetic multi-service clinic")
    first_room, second_room = [_resource(c, owner, branch["id"], name)
                               for name in ("Synthetic first room", "Synthetic second room")]
    second_service = c.post("/api/v1/services", headers=owner, json={
        "name": "Second synthetic service", "duration_min": 25, "capacity": 1,
    })
    assert second_service.status_code == 201, second_service.text
    service_id = second_service.json()["id"]
    first_scope = ids | {"branch_id": branch["id"], "resource_id": first_room["id"]}
    second_scope = professional(c, owner, "Independent second provider") | {
        "service_id": service_id, "branch_id": branch["id"], "resource_id": second_room["id"],
    }
    start = (datetime.now(UTC) + timedelta(days=3)).replace(hour=9, minute=0, second=0, microsecond=0)
    originals = [slot(c, owner, scope, start + timedelta(hours=i))
                 for i, scope in enumerate((first_scope, second_scope))]
    reserved = group(c, customer, originals)
    targets = [slot(c, owner, scope, start + timedelta(hours=i + 2))
               for i, scope in enumerate((first_scope, second_scope))]
    root = f"{GROUPS}/{reserved['id']}"
    action = root + "/reschedule"
    payload = move(reserved, targets)
    reviewed = c.post(action + "/preview", headers=customer, json=payload)
    assert reviewed.status_code == 200, reviewed.text

    _slot(c, owner, second_scope, start + timedelta(hours=4), published=False, allocation="walk_in")
    queue = "/api/v1/queue"
    counter = c.post(queue + "/counters", headers=owner, json={"name": "Second service desk", "service_id": service_id})
    assert counter.status_code == 201, counter.text
    members = c.get(queue + "/counter-staff", headers=owner).json()
    owner_id = next(member["user_id"] for member in members if member["role"] == "owner")
    assignment = c.put(f"{queue}/counters/{counter.json()['id']}/assignments/{owner_id}", headers=owner,
                       json={"assigned": True})
    assert assignment.status_code == 200, assignment.text
    mode = f"/api/v1/services/{service_id}/mode"
    changed = c.patch(mode, headers=owner, json={"mode": "queue_only", "expected_version": 1})
    assert changed.status_code == 200, changed.text

    def available() -> set[str]:
        response = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
        assert response.status_code == 200, response.text
        return {entry["id"] for entry in response.json()}

    assert available() == {targets[0]}
    headers = key(customer)
    denied = c.post(action, headers=headers, json=payload)
    assert denied.status_code == 409 and denied.json()["code"] == "SLOT_UNAVAILABLE", denied.text
    assert c.get(root, headers=customer).json() == reserved
    assert counts(c, owner) == (2, 1, 2)
    reopened = c.patch(mode, headers=owner, json={"mode": "hybrid", "expected_version": 2})
    assert reopened.status_code == 200, reopened.text
    assert available() == set(targets)
    assert c.get(root, headers=customer).json() == reserved

    changed = c.post(action, headers=headers, json=payload)
    assert changed.status_code == 201, changed.text
    receipt = changed.json()
    assert [(row["slot"]["id"], row["token_number"]) for row in receipt["items"]] == list(zip(targets, (3, 4)))
    replay = c.post(action, headers=headers, json=payload)
    assert replay.status_code == 201 and replay.json() == receipt
    assert counts(c, owner) == (4, 1, 4)


def test_group_retry_waits_for_restored_shared_resource_and_released_competing_visit(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, other_customer = login(c), login(c)
    branch = _branch(c, owner, "Group recovery clinic")
    machine = _resource(c, owner, branch["id"], "Shared imaging machine")
    scope = fields | {"branch_id": branch["id"]}
    assigned = scope | {"resource_id": machine["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    originals = [_slot(c, owner, scope, start + timedelta(hours=i)) for i in range(2)]
    original = group(c, customer, originals)
    target_start = start + timedelta(hours=2)
    targets = [_slot(c, owner, assigned, target_start + timedelta(minutes=45 * i)) for i in range(2)]
    group_path = f"{GROUPS}/{original['id']}"
    action = group_path + "/reschedule"
    payload, headers = move(original, targets), key(customer)
    reviewed = c.post(action + "/preview", headers=customer, json=payload)
    assert reviewed.status_code == 200, reviewed.text
    assert [row["slot_id"] for row in reviewed.json()["members"]] == targets

    incident = f"{PATH}/{uuid4()}"
    reported = c.put(incident, headers=owner, json={
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": machine["id"],
        "blocks_appointments": True, **window(target_start, target_start + timedelta(hours=2)),
    })
    assert reported.status_code == 200, reported.text

    def refused() -> None:
        result = c.post(action, headers=headers, json=payload)
        assert (result.status_code, result.json()["code"]) == (409, "SLOT_UNAVAILABLE"), result.text
        assert c.get(group_path, headers=customer).json() == original

    refused()
    assert counts(c, owner) == (2, 1, 2)
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    assert c.get(group_path, headers=customer).json() == original
    bookings = "/api/v1/schedule/bookings"
    other = c.post(bookings, headers=key(other_customer), json={"slot_id": targets[1]})
    assert other.status_code == 201, other.text
    refused()
    assert counts(c, owner) == (3, 1, 3)
    assert c.get(bookings, headers=other_customer).json() == [other.json()]

    cancelled = c.patch(f"{bookings}/{other.json()['id']}", headers=other_customer,
                        json={"action": "cancel", "expected_version": other.json()["version"]})
    assert cancelled.status_code == 200, cancelled.text
    assert c.get(group_path, headers=customer).json() == original

    barrier = Barrier(2)

    def retry():
        barrier.wait(timeout=5)
        return c.post(action, headers=headers, json=payload)

    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(retry) for _ in range(2)]
        first, replay = [attempt.result(timeout=15) for attempt in attempts]
    assert first.status_code == replay.status_code == 201, (first.text, replay.text)
    receipt = first.json()
    assert replay.json() == receipt and receipt["id"] == original["id"]
    assert [(row["slot"]["id"], row["token_number"]) for row in receipt["items"]] == list(zip(targets, (4, 5)))
    assert counts(c, owner) == (5, 1, 5)
    assert c.get(group_path, headers=customer).json() == receipt
    # Availability on a historical receipt's slot is a live projection.
    [preserved] = c.get(bookings, headers=other_customer).json()
    assert preserved["slot"]["id"] == cancelled.json()["slot"]["id"]
    assert tuple(preserved[key] for key in ("id", "token_number", "version", "status")) == (
        other.json()["id"], 3, cancelled.json()["version"], "cancelled",
    )


def test_group_move_preserves_waitlist_seniority_after_held_dependent_slot_is_declined(
    schedule_client: TestClient,
) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, first_waiting, second_waiting = (login(c) for _ in range(3))
    profile = dependent(c, customer)
    alternative = fields | professional(c, owner, "Independent synthetic professional")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    own_original, dependent_original, own_target, held_target = [
        _slot(c, owner, fields, start + timedelta(hours=hour)) for hour in range(4)
    ]
    alternate_target = _slot(c, owner, alternative, start + timedelta(hours=3))
    create_body = items(own_original, dependent_original)
    create_body["items"][1]["dependent_id"] = profile["id"]
    created = c.post(GROUPS, headers=key(customer), json=create_body)
    assert created.status_code == 201, created.text
    original = created.json()
    path = f"{GROUPS}/{original['id']}"
    action = path + "/reschedule"
    initial_choice = move(original, [own_target, held_target])
    reviewed = c.post(action + "/preview", headers=customer, json=initial_choice)
    assert reviewed.status_code == 200, reviewed.text
    for actor in (first_waiting, second_waiting):
        _join(c, actor, fields, start)
    issued = _issue(c, owner, held_target)
    assert issued.status_code == 201, issued.text
    hold = issued.json()
    assert c.get(OFFERS, headers=first_waiting).json() == {"items": [hold]}

    denied = c.post(action, headers=key(customer), json=initial_choice)
    assert (denied.status_code, denied.json()["code"]) == (409, "SLOT_UNAVAILABLE"), denied.text
    assert c.get(path, headers=customer).json() == original
    assert counts(c, owner) == (2, 1, 2)
    declined = c.patch(f"{OFFERS}/{hold['id']}/decline", headers=first_waiting,
                       json={"expected_version": hold["version"]})
    assert declined.status_code == 200 and declined.json()["status"] == "declined", declined.text
    assert c.get(path, headers=customer).json() == original
    replacement = _issue(c, owner, held_target)
    assert replacement.status_code == 201, replacement.text
    assert c.get(OFFERS, headers=second_waiting).json() == {"items": [replacement.json()]}

    selected = move(original, [own_target, alternate_target])
    preview = c.post(action + "/preview", headers=customer, json=selected)
    assert preview.status_code == 200, preview.text
    headers = key(customer)
    committed = c.post(action, headers=headers, json=selected)
    assert committed.status_code == 201, committed.text
    receipt = committed.json()
    assert [(row["slot"]["id"], row["token_number"]) for row in receipt["items"]] == [
        (own_target, 3), (alternate_target, 4),
    ]
    assert receipt["items"][1]["dependent"] == profile
    assert c.post(action, headers=headers, json=selected).json() == receipt
    assert c.get(OFFERS, headers=second_waiting).json() == {"items": [replacement.json()]}
    bookings = "/api/v1/schedule/bookings"
    assert c.get(bookings, headers=second_waiting).json() == []
    accepted = c.post(f"{OFFERS}/{replacement.json()['id']}/accept", headers=key(second_waiting),
                      json={"expected_version": replacement.json()["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == held_target, accepted.text
    assert accepted.json()["token_number"] == 5
    assert c.get(bookings, headers=first_waiting).json() == []
    assert c.get(path, headers=customer).json() == receipt
    assert counts(c, owner) == (5, 1, 5)


def test_restored_rolling_rule_does_not_move_group_until_exact_future_slots_are_selected(
    schedule_client: TestClient,
) -> None:
    from zoneinfo import ZoneInfo

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, fields = setup(c, timezone=zone.key)
    customer, adjacent = login(c), login(c)
    day = datetime.now(zone).date() + timedelta(days=2)
    future_day = day + timedelta(days=1)
    start = datetime.combine(day, datetime.min.time(), zone)
    schedule = "/api/v1/schedule"
    recurring = schedule + "/recurring"
    policy = {"first_date": day.isoformat(), "opens": "00:00", "closes": "01:00",
              "weekdays": [day.weekday(), future_day.weekday()], "horizon_days": 7, "buffer_min": 0,
              "closed_dates": [future_day.isoformat()]}
    made = c.post(recurring, headers=owner, json=fields | policy)
    assert made.status_code == 201 and made.json()["created"] == 2, made.text
    rule = f"{recurring}/{made.json()['id']}"

    def catalog(target_day) -> list[str]:
        reply = c.get(schedule + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": target_day.isoformat()})
        assert reply.status_code == 200, reply.text
        return [row["id"] for row in reply.json()]

    original_slots = catalog(day)
    original = group(c, customer, original_slots)
    neighboring = _slot(c, owner, fields, start + timedelta(days=1, hours=2))
    bookings = schedule + "/bookings"
    neighbor_receipt = c.post(bookings, headers=key(adjacent), json={"slot_id": neighboring})
    assert neighbor_receipt.status_code == 201, neighbor_receipt.text
    path = f"{GROUPS}/{original['id']}"
    action = path + "/reschedule"
    assert catalog(day) == [] and catalog(future_day) == []
    assert c.post(rule + "/stop", headers=owner).status_code == 200
    revised = c.patch(rule, headers=owner, json=policy | {"closed_dates": []})
    assert revised.status_code == 200 and not revised.json()["active"], revised.text
    assert catalog(future_day) == [] and c.get(path, headers=customer).json() == original

    resumed = c.post(rule + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["created"] == 2, resumed.text
    options = catalog(future_day)
    assert len(options) == 2 and c.get(path, headers=customer).json() == original
    assert counts(c, owner) == (3, 1, 3)

    payload = move(original, options)
    reviewed = c.post(action + "/preview", headers=customer, json=payload)
    assert reviewed.status_code == 200, reviewed.text
    assert [member["slot_id"] for member in reviewed.json()["members"]] == options
    assert c.get(path, headers=customer).json() == original
    headers = key(customer)
    moved = c.post(action, headers=headers, json=payload)
    assert moved.status_code == 201, moved.text
    receipt = moved.json()
    assert [(row["slot"]["id"], row["token_number"]) for row in receipt["items"]] == list(zip(options, (4, 5)))
    assert c.post(action, headers=headers, json=payload).json() == receipt
    assert catalog(day) == original_slots and catalog(future_day) == []
    assert c.get(bookings, headers=adjacent).json() == [neighbor_receipt.json()]
    assert counts(c, owner) == (5, 1, 5)


def test_group_can_move_at_neighboring_groups_exact_equipment_release(schedule_client: TestClient) -> None:
    from test_appointment_recovery import _slot as equipped_slot
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    first, neighboring = login(c), login(c)
    branch = _branch(c, owner, "Two-group imaging clinic")
    machine = _resource(c, owner, branch["id"], "Shared imaging room")
    assignment = {"branch_id": branch["id"], "resource_id": machine["id"]}
    other_provider = fields | professional(c, owner, "Second synthetic imaging clinician")
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    originals = [_slot(c, owner, fields, at + timedelta(hours=i)) for i in range(2)]
    first_receipt = group(c, first, originals)
    neighbor_slot = str(equipped_slot(c, owner, other_provider | assignment, at + timedelta(hours=3), buffer=10))
    neighbor_later = _slot(c, owner, other_provider | assignment, at + timedelta(hours=6))
    neighbor_receipt = group(c, neighboring, [neighbor_slot, neighbor_later])
    earlier_target = _slot(c, owner, fields | assignment, at + timedelta(hours=2))
    boundary = at + timedelta(hours=3, minutes=40)
    later_target = _slot(c, owner, fields | assignment, boundary)
    path = f"{GROUPS}/{first_receipt['id']}"
    neighbor_path = f"{GROUPS}/{neighbor_receipt['id']}"
    denied = c.post(path + "/reschedule", headers=key(first), json=move(first_receipt, [earlier_target, neighbor_slot]))
    assert (denied.status_code, denied.json()["code"]) == (409, "SLOT_UNAVAILABLE"), denied.text
    assert c.get(path, headers=first).json() == first_receipt
    assert counts(c, owner) == (4, 2, 4)

    chosen = move(first_receipt, [earlier_target, later_target])
    preview = c.post(path + "/reschedule/preview", headers=first, json=chosen)
    assert preview.status_code == 200, preview.text
    assert c.get(path, headers=first).json() == first_receipt
    headers = key(first)
    saved = c.post(path + "/reschedule", headers=headers, json=chosen)
    assert saved.status_code == 201, saved.text
    receipt = saved.json()
    assert [row["slot"]["id"] for row in receipt["items"]] == [earlier_target, later_target]
    assert [row["token_number"] for row in receipt["items"]] == [5, 6]
    assert datetime.fromisoformat(receipt["items"][1]["slot"]["starts_at"]) == datetime.fromisoformat(
        neighbor_receipt["items"][0]["slot"]["ends_at"]
    ) == boundary
    assert c.post(path + "/reschedule", headers=headers, json=chosen).json() == receipt
    assert c.get(neighbor_path, headers=neighboring).json() == neighbor_receipt
    assert counts(c, owner) == (6, 2, 6)


def test_group_finish_by_exact_boundary_preserves_adjacent_waitlist_hold(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_appointment_recovery import _slot as buffered_slot

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, waiting = login(c), login(c)
    branch = _branch(c, owner, "Finish-by clinic")
    equipment = _resource(c, owner, branch["id"], "Shared treatment room")
    assigned = fields | {"branch_id": branch["id"], "resource_id": equipment["id"]}
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    originals = [_slot(c, owner, assigned, at + timedelta(hours=i)) for i in range(2)]
    early = _slot(c, owner, assigned, at + timedelta(hours=2))
    buffered = str(buffered_slot(c, owner, assigned, at + timedelta(hours=3), buffer=10))
    cutoff = at + timedelta(hours=3, minutes=40)
    held = _slot(c, owner, assigned, cutoff)
    receipt = group(c, customer, originals, deadline=cutoff.isoformat())
    _join(c, waiting, fields, at)
    issued = _issue(c, owner, held)
    assert issued.status_code == 201, issued.text
    hold = issued.json()
    root = f"{GROUPS}/{receipt['id']}"
    action = root + "/reschedule"
    selection = move(receipt, [early, buffered])
    late_by_one = selection | {"deadline": (cutoff - timedelta(microseconds=1)).isoformat()}
    unsuited = c.post(action + "/preview", headers=customer, json=late_by_one)
    assert unsuited.status_code == 200 and unsuited.json()["requires_risk_acceptance"], unsuited.text
    exact = c.post(action + "/preview", headers=customer, json=selection)
    assert exact.status_code == 200 and not exact.json()["requires_risk_acceptance"], exact.text
    assert datetime.fromisoformat(exact.json()["upper_finish"]) == cutoff
    assert c.get(root, headers=customer).json() == receipt
    assert c.get(OFFERS, headers=waiting).json() == {"items": [hold]}
    assert counts(c, owner) == (2, 1, 2)

    headers = key(customer)
    refused = c.post(action, headers=headers, json=late_by_one)
    assert (refused.status_code, refused.json()["code"]) == (409, "DEADLINE_RISK"), refused.text
    moved = c.post(action, headers=headers, json=selection)
    assert moved.status_code == 201, moved.text
    assert [row["slot"]["id"] for row in moved.json()["items"]] == [early, buffered]
    assert c.post(action, headers=headers, json=selection).json() == moved.json()
    assert c.get(OFFERS, headers=waiting).json() == {"items": [hold]}
    next_booking = c.post(f"{OFFERS}/{hold['id']}/accept", headers=key(waiting), json={"expected_version": hold["version"]})
    assert next_booking.status_code == 201, next_booking.text
    assert next_booking.json()["slot"]["id"] == held and next_booking.json()["token_number"] == 5
    assert c.get(root, headers=customer).json() == moved.json()
    assert counts(c, owner) == (5, 1, 5)


def test_group_move_rechecks_new_other_business_appointment_for_exact_dependent(schedule_client: TestClient) -> None:
    from test_slot_assignments import professional

    c = schedule_client
    owner, primary = setup(c, timezone="UTC")
    separate, separate_fields = setup(c, timezone="UTC")
    customer = login(c)
    profile = dependent(c, customer)
    alternative = primary | professional(c, owner, "Independent follow-up clinician")
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    original_slots = [_slot(c, owner, assignment, at) for assignment in (primary, alternative)]
    selections = [_slot(c, owner, assignment, at + timedelta(hours=1)) for assignment in (primary, alternative)]
    body = items(*original_slots)
    body["items"][1]["dependent_id"] = profile["id"]
    created = c.post(GROUPS, headers=key(customer), json=body)
    assert created.status_code == 201, created.text
    original = created.json()
    path = f"{GROUPS}/{original['id']}"
    action = path + "/reschedule"
    proposed = move(original, selections)
    assert c.post(action + "/preview", headers=customer, json=proposed).status_code == 200

    other_booking_start = at + timedelta(hours=1, minutes=10)
    other_slot = _slot(c, separate, separate_fields, other_booking_start)
    bookings = "/api/v1/schedule/bookings"
    added = c.post(bookings, headers=key(customer), json={"slot_id": other_slot, "dependent_id": profile["id"]})
    assert added.status_code == 201, added.text
    retained = added.json()
    failed = c.post(action, headers=key(customer), json=proposed)
    assert (failed.status_code, failed.json()["code"]) == (409, "CUSTOMER_OVERLAP"), failed.text
    assert c.get(path, headers=customer).json() == original
    assert counts(c, owner) == (2, 1, 2)
    assert counts(c, separate) == (1, 0, 1)

    exact_end = datetime.fromisoformat(retained["slot"]["ends_at"])
    later = _slot(c, owner, alternative, exact_end)
    chosen = move(original, [selections[0], later])
    reviewed = c.post(action + "/preview", headers=customer, json=chosen)
    assert reviewed.status_code == 200, reviewed.text
    headers = key(customer)
    saved = c.post(action, headers=headers, json=chosen)
    assert saved.status_code == 201, saved.text
    receipt = saved.json()
    assert [row["slot"]["id"] for row in receipt["items"]] == [selections[0], later]
    assert receipt["items"][1]["dependent"] == profile
    assert datetime.fromisoformat(receipt["items"][1]["slot"]["starts_at"]) == exact_end
    assert c.post(action, headers=headers, json=chosen).json() == receipt
    assert next(row for row in c.get(bookings, headers=customer).json() if row["id"] == retained["id"]) == retained
    assert counts(c, owner) == (4, 1, 4)
    assert counts(c, separate) == (1, 0, 1)
