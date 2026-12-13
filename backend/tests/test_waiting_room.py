"""Privacy boundary for public waiting-room tickets in PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import schedule_api, waiting_room_api

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_waiting_room_grants_are_redacted_tenant_scoped_and_revocable(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    zone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=zone)
    second, _ = setup(c, timezone=zone)
    customer = login(c)

    def create(path: str, data: dict, headers: dict[str, str] = owner) -> dict:
        r = c.post("/api/v1"+path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=data)
        assert r.status_code == 201, r.text
        return r.json()

    lane = create("/queue/sessions", {"service_id": ids["service_id"]})
    lane_path = f"/api/v1/queue/sessions/{lane['id']}"
    setting = lane_path+"/display"
    public = "/api/v1/waiting-room"
    roster = c.get("/api/v1/queue/counter-staff", headers=owner).json()
    me = next(r["user_id"] for r in roster if r["role"] == "owner")
    counter = create("/queue/counters", {"service_id": ids["service_id"], "name": "Private station label"})
    assert c.put(f"/api/v1/queue/counters/{counter['id']}/assignments/{me}", headers=owner,
                 json={"assigned": True}).status_code == 200
    ticket = create(f"/queue/sessions/{lane['id']}/tokens", {})
    create(f"/queue/sessions/{lane['id']}/tokens", {})
    walk = create("/schedule/slots", ids | {"starts_at": (now + timedelta(minutes=20)).isoformat(),
        "buffer_min": 0, "allocation": "walk_in"})
    appt = create("/schedule/slots", ids | {"starts_at": (now + timedelta(minutes=60)).isoformat(),
        "buffer_min": 0, "allocation": "appointment", "published": True})
    booking = create("/schedule/bookings", {"slot_id": appt["id"]}, customer)
    called = create(f"/queue/sessions/{lane['id']}/call-next", {"counter_id": counter["id"], "slot_id": walk["id"],
        "expected_token_id": ticket["id"], "expected_version": 1})

    assert c.get(setting, headers=owner).json()["enabled"] is False
    assert c.post(setting, headers=second).status_code == 404
    assert c.get(setting, headers=customer | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    assert c.get(public, headers=customer).status_code == 404
    grant = c.post(setting, headers=owner)
    assert grant.status_code == 200 and grant.headers["Cache-Control"] == "no-store", grant.text
    key = grant.json()["display_key"]
    access = {"Authorization": "Display "+key, "X-Tenant-ID": second["X-Tenant-ID"]}
    assert grant.json()["stations"] == [{"counter": "Counter 1", "internal_name": "Private station label"}]
    response = c.get(public, headers=access)
    assert response.headers["Cache-Control"] == "no-store" and response.headers["Referrer-Policy"] == "no-referrer"
    assert response.json() == {"tokens": [
        {"token_number": ticket["token_number"], "state": "Called", "counter": "Counter 1"},
    ]}
    assert booking["id"] not in response.text and counter["id"] not in response.text
    assert "Private station label" not in response.text
    action = f"/api/v1/schedule/reception-bookings/{called['id']}"
    recall = c.patch(action, headers=owner, json={"action": "recall", "expected_version": 1})
    assert recall.status_code == 200, recall.text
    assert c.get(public, headers=access).json() == {"tokens": [
        {"token_number": ticket["token_number"], "state": "Called again", "counter": "Counter 1"},
    ]}
    assert c.patch(f"/api/v1/schedule/reception-bookings/{booking['id']}", headers=owner,
                   json={"action": "recall", "expected_version": 1}).status_code == 409
    assert "display_key" not in c.get(setting, headers=owner).text
    new_key = c.post(setting, headers=owner).json()["display_key"]
    assert new_key != key and c.get(public, headers=access).status_code == 404
    new_access = {"Authorization": "Display "+new_key}
    assert c.delete(setting, headers=second).status_code == 404
    assert c.get(public, headers=new_access).status_code == 200
    assert c.delete(setting, headers=owner).json()["enabled"] is False
    assert c.get(public, headers=new_access).status_code == 404

    renewed = c.post(setting, headers=owner).json()
    valid = {"Authorization": "Display "+renewed["display_key"]}
    assert c.get(public, headers=valid).status_code == 200
    class Future(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(hours=9)).astimezone(tz)

    with monkeypatch.context() as scope:
        scope.setattr(waiting_room_api, "datetime", Future)
        assert c.get(public, headers=valid).status_code == 404
    assert c.patch(f"/api/v1/schedule/reception-bookings/{called['id']}", headers=owner,
                   json={"action": "cancel", "expected_version": 2}).status_code == 200
    assert c.get(public, headers=valid).json() == {"tokens": []}
    waiting = c.get(lane_path+"/tokens", headers=owner).json()[0]
    assert c.patch(f"{lane_path}/tokens/{waiting['id']}/cancel", headers=owner,
                   json={"expected_version": waiting["version"]}).status_code == 200
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 1}).status_code == 200
    assert c.get(public, headers=valid).status_code == 404
    assert c.get("/api/v1/schedule/bookings", headers=customer).json()[0]["status"] == "confirmed"


def test_held_call_moves_only_to_an_available_assigned_counter(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    zone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=zone)
    other, other_ids = setup(c, timezone=zone)

    def create(path, data, who=owner):
        response = c.post("/api/v1"+path, json=data, headers=who | {"Idempotency-Key": uuid4().hex})
        assert response.status_code == 201, response.text
        return response.json()

    def station(name, who=owner, scope=ids):
        return create("/queue/counters", {"name": name, "service_id": scope["service_id"]}, who)["id"]

    source, target, hidden = [station(name) for name in ("Front", "Next", "Other")]
    foreign = station("Foreign", other, other_ids)
    me = next(row["user_id"] for row in c.get("/api/v1/queue/counter-staff", headers=owner).json()
              if row["role"] == "owner")

    def assign(to, enabled=True):
        assert c.put(f"/api/v1/queue/counters/{to}/assignments/{me}", headers=owner,
                     json={"assigned": enabled}).status_code == 200

    assign(source)
    assign(target)
    lane = create("/queue/sessions", {"service_id": ids["service_id"]})
    zone_path = "/queue/sessions/"+lane["id"]
    token = create(zone_path+"/tokens", {})
    next_token = create(zone_path+"/tokens", {})
    reserve = create("/schedule/slots", ids | {"allocation": "walk_in", "buffer_min": 0,
                      "starts_at": (now + timedelta(minutes=15)).isoformat()})
    called = create(zone_path+"/call-next", {"counter_id": source, "expected_token_id": token["id"],
                                            "expected_version": 1, "slot_id": reserve["id"]})
    grant = c.post("/api/v1"+zone_path+"/display", headers=owner).json()
    display = {"Authorization": "Display "+grant["display_key"]}
    reference = c.post("/api/v1"+zone_path+"/tokens/"+token["id"]+"/reference", headers=owner).json()["reference"]
    status = {"Authorization": "Ticket "+reference}
    visit = "/api/v1/schedule/reception-bookings/"+called["id"]

    def change(action, version, who=owner, **extra):
        return c.patch(visit, headers=who, json={"action": action, "expected_version": version, **extra})

    assert change("transfer_call", 1, target_counter_id=target).status_code == 409
    assert change("hold_call", 1, who=other).status_code == 404
    assert change("hold_call", 1).json()["call_held"] is True
    assert change("start", 2).json()["code"] == "CALL_ON_HOLD"
    assert change("recall", 2).json()["code"] == "CALL_ON_HOLD"
    assert change("transfer_call", 1, target_counter_id=target).json()["code"] == "STALE_VERSION"
    assert change("transfer_call", 2, target_counter_id=hidden).status_code == 403
    assert change("transfer_call", 2, target_counter_id=foreign).json()["code"] == "TRANSFER_UNAVAILABLE"
    assert c.get("/api/v1/ticket-status", headers=status).json()["status"] == "held"
    assert c.get("/api/v1/waiting-room", headers=display).json()["tokens"] == [
        {"token_number": token["token_number"], "counter": "Counter 1", "state": "On hold"},
    ]
    with ThreadPoolExecutor(max_workers=2) as pool:
        transfers = list(pool.map(lambda _: change("transfer_call", 2, target_counter_id=target), range(2)))
    assert sorted(response.status_code for response in transfers) == [200, 409]
    assert next(response.json() for response in transfers if response.status_code == 200) == called | {
        "counter_id": target, "version": 3, "call_held": True,
    }
    stations = {item["id"]: item for item in c.get("/api/v1/queue/my-counters", headers=owner).json()}
    assert stations[source]["active"] is None
    assert stations[target]["active"]["call_held"]
    assert stations[source]["next_token"]["id"] == next_token["id"]
    assert c.get("/api/v1/waiting-room", headers=display).json()["tokens"] == [
        {"token_number": token["token_number"], "counter": "Counter 2", "state": "On hold"},
    ]
    other_reserve = create("/schedule/slots", ids | {"allocation": "walk_in", "buffer_min": 0,
                            "starts_at": (now + timedelta(minutes=55)).isoformat()})
    sibling = create(zone_path+"/call-next", {"counter_id": source, "expected_token_id": next_token["id"],
                                              "expected_version": 1, "slot_id": other_reserve["id"]})
    assert change("transfer_call", 3, target_counter_id=source).json()["code"] == "COUNTER_BUSY"
    assert c.get("/api/v1/schedule/reception-bookings", headers=owner).json()[0]["id"] == sibling["id"]
    assign(target, False)
    assert change("resume_call", 3).status_code == 403
    assign(target)
    assert change("resume_call", 3).json() == called | {"counter_id": target, "version": 4}
    assert c.get("/api/v1/ticket-status", headers=status).json()["status"] == "called"
    held = change("hold_call", 4)
    assert held.status_code == 200
    assert change("cancel", 5).status_code == 200
    assert c.get("/api/v1/ticket-status", headers=status).json()["status"] == "cancelled"

    sibling_ref = c.post("/api/v1"+zone_path+"/tokens/"+next_token["id"]+"/reference", headers=owner)
    assert sibling_ref.status_code == 200, sibling_ref.text
    sibling_status = {"Authorization": "Ticket "+sibling_ref.json()["reference"]}

    def public_state(expected: str, board_state: str | None) -> None:
        for headers, number, state in (
            (status, token["token_number"], "cancelled"),
            (sibling_status, next_token["token_number"], expected),
        ):
            receipt = c.get("/api/v1/ticket-status", headers=headers)
            assert receipt.status_code == 200 and receipt.headers["Cache-Control"] == "no-store"
            assert receipt.json() == {
                "token_number": number, "business_date": lane["business_date"], "status": state,
            }
        board = c.get("/api/v1/waiting-room", headers=display)
        assert board.status_code == 200 and board.headers["Cache-Control"] == "no-store"
        assert board.json()["tokens"] == ([] if board_state is None else [
            {"token_number": next_token["token_number"], "counter": "Counter 1", "state": board_state},
        ])

    public_state("called", "Called")
    assert change("resume_call", 5).status_code == 409
    public_state("called", "Called")

    class ShiftClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(minutes=56)).astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", ShiftClock)
    sibling_path = "/api/v1/schedule/reception-bookings/"+sibling["id"]
    started = c.patch(sibling_path, headers=owner, json={"action": "start", "expected_version": 1})
    assert started.status_code == 200, started.text
    public_state("serving", "Serving")
    assert change("start", 6).status_code == 409
    public_state("serving", "Serving")
    finished = c.patch(sibling_path, headers=owner, json={"action": "complete", "expected_version": 2})
    assert finished.status_code == 200, finished.text
    public_state("completed", None)


def test_paused_lane_preserves_held_call_until_explicit_transfer_after_resume(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)

    def create(path: str, payload: dict, headers: dict[str, str] = owner) -> dict:
        response = c.post("/api/v1" + path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    queue = "/api/v1/queue"
    staff = c.get(queue + "/counter-staff", headers=owner)
    assert staff.status_code == 200, staff.text
    operator = next(row["user_id"] for row in staff.json() if row["role"] == "owner")
    source, target = [
        create("/queue/counters", {"name": name, "service_id": ids["service_id"]})["id"]
        for name in ("Desk A", "Desk B")
    ]
    for counter in (source, target):
        assigned = c.put(f"{queue}/counters/{counter}/assignments/{operator}", headers=owner,
                         json={"assigned": True})
        assert assigned.status_code == 200, assigned.text

    session = create("/queue/sessions", {"service_id": ids["service_id"]})
    lane = f"/queue/sessions/{session['id']}"
    first = create(lane + "/tokens", {})
    second = create(lane + "/tokens", {})
    walk = create("/schedule/slots", ids | {"starts_at": (now + timedelta(minutes=15)).isoformat(),
                  "buffer_min": 0, "allocation": "walk_in"})
    appointment = create("/schedule/slots", ids | {"starts_at": (now + timedelta(minutes=75)).isoformat(),
                         "buffer_min": 0, "allocation": "appointment", "published": True})
    booked = create("/schedule/bookings", {"slot_id": appointment["id"]}, customer)
    called = create(lane + "/call-next", {
        "counter_id": source, "slot_id": walk["id"], "expected_token_id": first["id"], "expected_version": 1,
    })
    booking = "/api/v1/schedule/reception-bookings/" + called["id"]

    def change(action: str, version: int, **extra: str):
        return c.patch(booking, headers=owner, json={"action": action, "expected_version": version, **extra})

    def projection(counter: str, *, public_counter: str, state: str, version: int) -> None:
        stations_response = c.get(queue + "/my-counters", headers=owner)
        assert stations_response.status_code == 200, stations_response.text
        stations = {station["id"]: station for station in stations_response.json()}
        other = target if counter == source else source
        assert stations[other]["active"] is None
        active = stations[counter]["active"]
        assert (active["id"], active["number"], active["version"], active["status"], active["call_held"]) == (
            called["id"], first["token_number"], version, "checked_in", state == "On hold",
        )
        assert all(stations[station]["next_token"]["id"] == second["id"] for station in stations)
        display_response = c.get("/api/v1/waiting-room", headers=display)
        assert display_response.status_code == 200, display_response.text
        assert display_response.json() == {"tokens": [
            {"token_number": first["token_number"], "counter": public_counter, "state": state},
        ]}
        visits = c.get("/api/v1/schedule/bookings", headers=customer)
        assert visits.status_code == 200, visits.text
        assert visits.json() == [booked]

    grant = c.post("/api/v1" + lane + "/display", headers=owner)
    assert grant.status_code == 200, grant.text
    display = {"Authorization": "Display " + grant.json()["display_key"]}
    held = change("hold_call", 1)
    assert held.status_code == 200, held.text
    assert held.json() == called | {"call_held": True, "version": 2}
    paused = c.patch("/api/v1" + lane, headers=owner, json={"action": "pause", "expected_version": 1})
    assert paused.status_code == 200, paused.text

    unavailable = change("transfer_call", 2, target_counter_id=target)
    assert (unavailable.status_code, unavailable.json()["code"]) == (409, "TRANSFER_UNAVAILABLE")
    projection(source, public_counter="Counter 1", state="On hold", version=2)

    opened = c.patch("/api/v1" + lane, headers=owner,
                     json={"action": "resume", "expected_version": paused.json()["version"]})
    assert opened.status_code == 200, opened.text
    projection(source, public_counter="Counter 1", state="On hold", version=2)

    moved = change("transfer_call", 2, target_counter_id=target)
    assert moved.status_code == 200, moved.text
    assert moved.json() == called | {"counter_id": target, "call_held": True, "version": 3}
    projection(target, public_counter="Counter 2", state="On hold", version=3)
    resumed = change("resume_call", 3)
    assert resumed.status_code == 200, resumed.text
    assert resumed.json() == called | {"counter_id": target, "version": 4}
    projection(target, public_counter="Counter 2", state="Called", version=4)


@pytest.mark.parametrize("rejoin_after_transfer", [False, True], ids=["transfer", "transfer-then-rejoin"])
def test_held_walk_in_waits_for_destination_to_clear_before_transfer(
    schedule_client: TestClient, rejoin_after_transfer: bool,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    queue = "/api/v1/queue"
    schedule = "/api/v1/schedule"

    def create(path: str, payload: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    source, destination = [create(f"{queue}/counters", {"name": label, "service_id": ids["service_id"]})["id"]
                           for label in ("Synthetic source", "Synthetic destination")]
    assigned_staff = c.get(f"{queue}/counter-staff", headers=owner)
    assert assigned_staff.status_code == 200, assigned_staff.text
    staff_id = next(row["user_id"] for row in assigned_staff.json() if row["role"] == "owner")
    for counter in (source, destination):
        assigned = c.put(f"{queue}/counters/{counter}/assignments/{staff_id}", headers=owner, json={"assigned": True})
        assert assigned.status_code == 200, assigned.text
    session = create(f"{queue}/sessions", {"service_id": ids["service_id"]})
    lane = f"{queue}/sessions/{session['id']}"
    tokens = [create(lane + "/tokens", {}) for _ in range(3)]
    visits = [create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=minutes)).isoformat(), "buffer_min": 0,
        "allocation": allocation, "published": allocation == "appointment",
    })["id"] for minutes, allocation in ((15, "walk_in"), (50, "walk_in"), (85, "walk_in"), (120, "appointment"))]
    preserved = create(schedule + "/bookings", {"slot_id": visits[3]}, customer)

    def call(index: int, counter: str) -> dict:
        return create(lane + "/call-next", {
            "counter_id": counter, "slot_id": visits[index],
            "expected_token_id": tokens[index]["id"], "expected_version": tokens[index]["version"],
        })

    first, second = call(0, source), call(1, destination)
    first_path, second_path = [f"{schedule}/reception-bookings/{visit['id']}" for visit in (first, second)]

    def patch(path: str, action: str, version: int, **extra):
        return c.patch(path, headers=owner, json={"action": action, "expected_version": version, **extra})

    hold = patch(first_path, "hold_call", first["version"])
    assert hold.status_code == 200 and hold.json()["call_held"] is True, hold.text
    held = hold.json()
    displayed = c.post(lane + "/display", headers=owner)
    assert displayed.status_code == 200, displayed.text
    display = {"Authorization": "Display " + displayed.json()["display_key"]}

    def board() -> dict[int, tuple[str, str]]:
        response = c.get("/api/v1/waiting-room", headers=display)
        assert response.status_code == 200, response.text
        return {row["token_number"]: (row["counter"], row["state"]) for row in response.json()["tokens"]}

    blocked = patch(first_path, "transfer_call", held["version"], target_counter_id=destination)
    assert blocked.status_code == 409 and blocked.json()["code"] == "COUNTER_BUSY", blocked.text
    assert board() == {first["token_number"]: ("Counter 1", "On hold"), second["token_number"]: ("Counter 2", "Called")}
    assert c.get(lane + "/tokens", headers=owner).json() == [tokens[2]]

    cleared = patch(second_path, "cancel", second["version"])
    assert cleared.status_code == 200 and cleared.json()["status"] == "cancelled", cleared.text
    assert board() == {first["token_number"]: ("Counter 1", "On hold")}
    transfer = patch(first_path, "transfer_call", held["version"], target_counter_id=destination)
    assert transfer.status_code == 200, transfer.text
    assert transfer.json() == held | {"counter_id": destination, "version": held["version"] + 1}
    assert board() == {first["token_number"]: ("Counter 2", "On hold")}
    assert c.get(lane + "/tokens", headers=owner).json() == [tokens[2]]
    resumed = patch(first_path, "resume_call", transfer.json()["version"])
    assert resumed.status_code == 200, resumed.text
    if rejoin_after_transfer:
        skipped = patch(first_path, "skip", resumed.json()["version"], skip_reason="not_present")
        assert skipped.status_code == 200 and skipped.json()["status"] == "skipped", skipped.text
        assert board() == {}
        missed = c.get(lane + "/skipped-tokens", headers=owner)
        assert missed.status_code == 200, missed.text
        [entry] = missed.json()
        assert entry["id"] == tokens[0]["id"] and entry["rejoin_block"] is None
        returned = c.patch(f"{lane}/tokens/{entry['id']}/rejoin", headers=owner,
                           json={"expected_version": entry["version"]})
        assert returned.status_code == 200, returned.text
        joined = returned.json()
        assert (joined["id"], joined["token_number"]) == (tokens[0]["id"], first["token_number"])
        assert [row["id"] for row in c.get(lane + "/tokens", headers=owner).json()] == [tokens[2]["id"], joined["id"]]
        assert board() == {}
        wrong = c.post(lane + "/call-next", headers=owner | {"Idempotency-Key": uuid4().hex}, json={
            "counter_id": destination, "slot_id": visits[0],
            "expected_token_id": joined["id"], "expected_version": joined["version"],
        })
        assert (wrong.status_code, wrong.json()["code"]) == (409, "QUEUE_CHANGED"), wrong.text
        third = call(2, source)
        assert third["token_number"] == tokens[2]["token_number"]
        assert board() == {third["token_number"]: ("Counter 1", "Called")}
        recalled = create(lane + "/call-next", {
            "counter_id": destination, "slot_id": visits[0],
            "expected_token_id": joined["id"], "expected_version": joined["version"],
        })
        assert (recalled["id"], recalled["token_number"]) == (first["id"], first["token_number"])
        assert c.get(lane + "/tokens", headers=owner).json() == []
    else:
        third = call(2, source)
        assert third["token_number"] == tokens[2]["token_number"]
    assert board() == {first["token_number"]: ("Counter 2", "Called"), third["token_number"]: ("Counter 1", "Called")}
    assert c.get(schedule + "/bookings", headers=customer).json() == [preserved]
