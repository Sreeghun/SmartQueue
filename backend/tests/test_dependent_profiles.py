"""Dependent profiles and booking lifecycle through isolated PostgreSQL."""
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from test_customer_reschedule import key, slot
from test_reschedule_proposals import offer
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
PROFILES = "/api/v1/account/dependents"
SCHEDULE = "/api/v1/schedule"


def test_profiles_are_private_bounded_and_require_authority(schedule_client: TestClient) -> None:
    c = schedule_client
    customer, outsider = login(c), login(c)
    assert c.get(PROFILES).status_code == 401
    assert c.post(PROFILES, headers=customer, json={"name": "Sample dependent"}).status_code == 422
    for name, consent in (("Sample dependent", 1), ("Sample dependent", False), ("   ", True),
                          ("x" * 81, True), ("Control\x00name", True)):
        assert c.post(PROFILES, headers=customer, json={"name": name, "confirm_authority": consent}).status_code == 422
    for i in range(10):
        response = c.post(PROFILES, headers=customer,
                          json={"name": f"  Sample dependent {i}  ", "confirm_authority": True})
        assert response.status_code == 201, response.text
        assert response.json()["name"] == f"Sample dependent {i}"
    items = c.get(PROFILES, headers=customer).json()["items"]
    assert len(items) == 10
    assert c.get(PROFILES, headers=outsider).json() == {"items": []}
    assert c.post(PROFILES, headers=customer,
                  json={"name": "Extra", "confirm_authority": True}).json()["code"] == "DEPENDENT_LIMIT"
    path = f"{PROFILES}/{items[0]['id']}"
    assert c.delete(path, headers=outsider).status_code == 404
    assert c.delete(path, headers=customer).status_code == 204
    assert c.delete(path, headers=customer).status_code == 204
    assert len(c.get(PROFILES, headers=customer).json()["items"]) == 9


def test_book_repeat_archive_and_reschedule_keep_private_link(schedule_client: TestClient) -> None:
    c = schedule_client
    staff, ids = setup(c)
    customer, outsider = login(c), login(c)
    profile = c.post(PROFILES, headers=customer, json={"name": "Private dependent", "confirm_authority": True}).json()
    start = datetime.now(UTC) + timedelta(days=2)
    old, direct, proposed, extra = (slot(c, staff, ids, start + timedelta(hours=i)) for i in range(4))
    endpoint = f"{SCHEDULE}/bookings"
    booking = {"slot_id": old, "dependent_id": profile["id"]}
    assert c.post(endpoint, headers=key(outsider), json=booking).status_code == 404
    assert c.post(f"{SCHEDULE}/reception-bookings", headers=key(staff), json=booking).status_code == 422
    request = key(customer)
    response = c.post(endpoint, headers=request, json=booking)
    assert response.status_code == 201, response.text
    original = response.json()
    assert original["dependent"] == profile
    assert c.post(endpoint, headers=request, json={"slot_id": old}).json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert c.get(endpoint, headers=outsider).json() == []
    assert "dependent" not in c.get(f"{SCHEDULE}/reception-bookings", headers=staff).json()[0]
    assert profile["name"] not in c.get(f"{SCHEDULE}/catalog").text
    assert c.delete(f"{PROFILES}/{profile['id']}", headers=customer).status_code == 204
    assert c.post(endpoint, headers=request, json=booking).json()["id"] == original["id"]
    assert c.post(endpoint, headers=key(customer), json=booking | {"slot_id": extra}).status_code == 404

    moved = c.post(f"{endpoint}/{original['id']}/reschedule", headers=key(customer),
                   json={"slot_id": direct, "expected_version": original["version"]})
    assert moved.status_code == 201, moved.text
    assert moved.json()["dependent"] == profile
    issued = offer(c, staff, moved.json(), proposed)
    assert issued.status_code == 201, issued.text
    assert profile["name"] not in issued.text
    final = c.post(f"{SCHEDULE}/reschedule-proposals/{issued.json()['id']}/accept",
                   headers=key(customer), json={"accept_risk": False})
    assert final.status_code == 201, final.text
    assert final.json()["dependent"] == profile
    history = c.get(endpoint, headers=customer).json()
    assert sorted(b["status"] for b in history) == ["cancelled", "cancelled", "confirmed"]
    assert all(b["dependent"] == profile for b in history)


def test_parallel_dependent_appointments_conflict_only_for_the_same_attendee(schedule_client: TestClient) -> None:
    from concurrent.futures import ThreadPoolExecutor

    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    second_business, second_fields = setup(c, timezone="UTC")
    customer = login(c)
    dependents = []
    for name in ("Synthetic first attendee", "Synthetic second attendee"):
        profile = c.post(PROFILES, headers=customer, json={"name": name, "confirm_authority": True})
        assert profile.status_code == 201, profile.text
        dependents.append(profile.json())

    same_time = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    provider = fields | professional(c, owner, "Parallel provider")
    targets = [slot(c, owner, scope, same_time) for scope in (fields, provider)]
    bookings = SCHEDULE + "/bookings"
    bodies = [{"slot_id": target, "dependent_id": dependent["id"]}
              for target, dependent in zip(targets, dependents, strict=True)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(c.post, bookings, headers=key(customer), json=body) for body in bodies]
        results = [request.result(timeout=20) for request in pending]
    assert [result.status_code for result in results] == [201, 201], [r.text for r in results]
    first, kept = [result.json() for result in results]
    assert [first["dependent"], kept["dependent"]] == dependents
    assert {first["token_number"], kept["token_number"]} == {1, 2}

    competing = slot(c, second_business, second_fields, same_time + timedelta(minutes=10))
    body = {"slot_id": competing, "dependent_id": dependents[0]["id"]}
    request = key(customer)
    blocked = c.post(bookings, headers=request, json=body)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "CUSTOMER_OVERLAP"), blocked.text
    assert {row["id"]: row for row in c.get(bookings, headers=customer).json()} == {
        first["id"]: first, kept["id"]: kept,
    }

    released = c.patch(f"{bookings}/{first['id']}", headers=customer,
                       json={"action": "cancel", "expected_version": first["version"]})
    assert released.status_code == 200 and released.json()["status"] == "cancelled", released.text
    retried = c.post(bookings, headers=request, json=body)
    assert retried.status_code == 201 and retried.json()["dependent"] == dependents[0], retried.text
    assert retried.json()["slot"]["id"] == competing and retried.json()["token_number"] == 1
    assert c.post(bookings, headers=request, json=body).json() == retried.json()
    history = {row["id"]: row for row in c.get(bookings, headers=customer).json()}
    assert set(history) == {first["id"], kept["id"], retried.json()["id"]}
    assert history[first["id"]]["status"] == "cancelled"
    assert history[kept["id"]] == kept and history[retried.json()["id"]] == retried.json()
