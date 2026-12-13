"""Run against disposable PostgreSQL; the Expo transport is always stubbed."""
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import mobile_push_worker
from app.main import app
from app.models import MobilePushAlert, MobilePushRegistration

from test_appointment_offers import _issue, _join, _slot
from test_customer_reschedule import book
from test_reschedule_proposals import offer
from test_schedule_api import login, schedule_client as pg_schedule_client, setup

schedule_client = pg_schedule_client
PATH = "/api/v1/account/mobile-push"


def enable(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOBILE_PUSH", "true")
    monkeypatch.setenv("SMARTQUEUE_EXPO_PUSH_ACCESS_TOKEN", "synthetic-only")
    sends = []

    def send(url, *, json, headers, **options):
        sends.append((url, json, headers, options))
        return httpx2.Response(200, request=httpx2.Request("POST", url), json={"data": {"status": "ok"}})

    monkeypatch.setattr(mobile_push_worker.httpx2, "post", send)
    return sends


def enroll(client: TestClient, actor, address=None):
    token = address or f"ExpoPushToken[{uuid4().hex}]"
    result = client.put(PATH, headers=actor, json={"address": token})
    assert result.status_code == 200, result.text
    assert result.json() == {"enabled": True, "available": True}
    assert result.headers["cache-control"] == "no-store"
    return token


def test_registration_is_private_default_off_and_revocable(schedule_client, monkeypatch):
    c = schedule_client
    monkeypatch.delenv("SMARTQUEUE_ENABLE_MOBILE_PUSH", raising=False)
    alice, bob = login(c), login(c)
    assert c.get(PATH).status_code == 401
    assert c.get(PATH, headers=alice).json() == {"enabled": False, "available": False}
    assert c.put(PATH, headers=alice, json={"address": "ExpoPushToken[synthetic123]"}).status_code == 503
    sends = enable(monkeypatch)
    sensitive = "do-not-return-private-input"
    invalid = c.put(PATH, headers=alice, json={"address": sensitive})
    assert invalid.status_code == 422 and sensitive not in invalid.text
    address = enroll(c, alice)
    enroll(c, alice, address)
    with Session(app.state.engine) as db:
        encrypted = db.scalar(select(MobilePushRegistration.address_ciphertext))
        assert encrypted and address not in encrypted
    assert c.put(PATH, headers=bob, json={"address": address}).status_code == 409
    assert c.get(PATH, headers=bob).json() == {"enabled": False, "available": True}
    assert c.delete(PATH, headers=bob).status_code == 200
    assert c.get(PATH, headers=alice).json()["enabled"]
    assert c.delete(PATH, headers=alice).status_code == 200
    enroll(c, bob, address)
    assert c.post("/api/v1/auth/logout", headers=bob).status_code == 200
    assert c.get(PATH, headers=bob).status_code == 401
    with Session(app.state.engine) as db:
        assert db.scalar(select(func.count()).select_from(MobilePushRegistration)) == 0
    assert sends == []


def test_committed_waitlist_and_proposal_push_are_generic_and_not_duplicate(schedule_client, monkeypatch):
    c = schedule_client
    sends = enable(monkeypatch)
    owner, ids = setup(c, timezone="UTC")
    customer, outsider = login(c), login(c)
    address = enroll(c, customer)
    outsider_address = enroll(c, outsider)
    start = datetime.now(UTC) + timedelta(days=2)
    original_slot, replacement, waitlist_slot = [_slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3)]
    original = book(c, customer, original_slot)
    proposed = offer(c, owner, original, replacement)
    assert proposed.status_code == 201, proposed.text
    assert offer(c, owner, original, replacement).json()["id"] == proposed.json()["id"]
    _join(c, customer, ids, start)
    waitlist = _issue(c, owner, waitlist_slot)
    assert waitlist.status_code == 201, waitlist.text
    assert sends == []
    for _ in range(2):
        mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert len(sends) == 2
    for url, payload, headers, options in sends:
        assert url == mobile_push_worker.EXPO_URL and headers == {"Authorization": "Bearer synthetic-only"}
        assert options["follow_redirects"] is False
        assert {k: v for k, v in payload.items() if k != "ttl"} == {
            "to": address, "title": "WINTERFELL", "body": "You have a new update. Open WINTERFELL to view it.",
            "channelId": "appointment-updates",
        }
        assert 0 < payload["ttl"] <= 300 and outsider_address not in str(payload)
    assert c.get("/api/v1/schedule/bookings", headers=customer).json()[0]["status"] == "confirmed"
    assert c.delete(PATH, headers=customer).status_code == 200


def test_closed_or_signed_out_proposals_do_not_send(schedule_client, monkeypatch):
    c = schedule_client
    sends = enable(monkeypatch)
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    enroll(c, customer)
    start = datetime.now(UTC) + timedelta(days=2)
    old, first, second = [_slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3)]
    original = book(c, customer, old)
    proposal = offer(c, owner, original, first)
    assert proposal.status_code == 201
    assert c.post(f"/api/v1/schedule/reschedule-proposals/{proposal.json()['id']}/decline", headers=customer, json={}).status_code == 200
    mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert not sends
    assert offer(c, owner, original, second).status_code == 201
    assert c.post("/api/v1/auth/logout", headers=customer).status_code == 200
    with Session(app.state.engine) as db:
        assert db.scalar(select(func.count()).select_from(MobilePushAlert)) == 0
    mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert not sends


def test_expired_sign_in_cannot_dispatch_but_new_session_can_enroll(schedule_client, monkeypatch):
    c = schedule_client
    sends = enable(monkeypatch)
    owner, ids = setup(c, timezone="UTC")
    first, second = login(c), login(c)
    address = enroll(c, first)
    start = datetime.now(UTC) + timedelta(days=2)
    old, new = [_slot(c, owner, ids, start + timedelta(hours=i)) for i in range(2)]
    assert offer(c, owner, book(c, first, old), new).status_code == 201
    with Session(app.state.engine) as db, db.begin():
        from app.main import access_session
        stored_session = access_session(db, app.state.secret, first["Authorization"].removeprefix("Bearer "))
        assert stored_session is not None
        stored_session.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert not sends
    assert c.get(PATH, headers=first).status_code == 401
    enroll(c, second, address)
    assert c.delete(PATH, headers=second).status_code == 200


def test_opt_out_discards_queued_hint_without_closing_appointment_or_proposal(schedule_client, monkeypatch):
    c = schedule_client
    sends = enable(monkeypatch)
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    previous_address = enroll(c, customer)
    start = datetime.now(UTC) + timedelta(days=2)
    old, first, second = [_slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3)]
    original = book(c, customer, old)
    proposal = offer(c, owner, original, first)
    assert proposal.status_code == 201
    path = f"/api/v1/schedule/reschedule-proposals/{proposal.json()['id']}/decline"
    with Session(app.state.engine) as db:
        assert db.scalar(select(func.count()).select_from(MobilePushAlert)) == 1

    opted_out = c.delete(PATH, headers=customer)
    assert opted_out.status_code == 200 and opted_out.json() == {"enabled": False, "available": True}
    with Session(app.state.engine) as db:
        assert db.scalar(select(func.count()).select_from(MobilePushAlert)) == 0
    new_address = enroll(c, customer)
    assert new_address != previous_address
    mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert not sends
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [original]
    assert c.post(path, headers=customer, json={}).status_code == 200

    assert offer(c, owner, original, second).status_code == 201
    for _ in range(2):
        mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert len(sends) == 1 and sends[0][1]["to"] == new_address
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [original]
    assert c.delete(PATH, headers=customer).status_code == 200


def test_accepted_waitlist_offer_is_not_notified_and_other_offer_still_gets_one_hint(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from uuid import UUID

    from test_appointment_offers import OFFERS
    from test_customer_reschedule import key

    c = schedule_client
    sends = enable(monkeypatch)
    owner, fields = setup(c, timezone="UTC")
    accepted_customer, waiting_customer = login(c), login(c)
    accepted_address, waiting_address = enroll(c, accepted_customer), enroll(c, waiting_customer)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    targets = [_slot(c, owner, fields, start + timedelta(hours=i)) for i in range(2)]
    for customer in (accepted_customer, waiting_customer):
        _join(c, customer, fields, start)
    replies = [_issue(c, owner, target) for target in targets]
    assert [reply.status_code for reply in replies] == [201, 201], [reply.text for reply in replies]
    accepted_offer, waiting_offer = [reply.json() for reply in replies]
    source_ids = {UUID(offer["id"]) for offer in (accepted_offer, waiting_offer)}
    with Session(app.state.engine) as db:
        assert set(db.scalars(select(MobilePushAlert.source_id).where(
            MobilePushAlert.kind == "waitlist", MobilePushAlert.source_id.in_(source_ids),
        ))) == source_ids
    path = f"{OFFERS}/{accepted_offer['id']}/accept"
    headers = key(accepted_customer)
    body = {"expected_version": accepted_offer["version"]}
    receipt = c.post(path, headers=headers, json=body)
    assert receipt.status_code == 201 and receipt.json()["slot"]["id"] == targets[0], receipt.text

    for _ in range(2):
        mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert len(sends) == 1
    assert sends[0][1]["to"] == waiting_address and accepted_address not in str(sends[0][1])
    assert sends[0][1]["body"] == "You have a new update. Open WINTERFELL to view it."
    bookings = "/api/v1/schedule/bookings"
    assert c.post(path, headers=headers, json=body).json() == receipt.json()
    assert c.get(bookings, headers=accepted_customer).json() == [receipt.json()]
    assert c.get(OFFERS, headers=waiting_customer).json() == {"items": [waiting_offer]}
    assert c.get(bookings, headers=waiting_customer).json() == []
    result = c.post(f"{OFFERS}/{waiting_offer['id']}/accept", headers=key(waiting_customer),
                    json={"expected_version": waiting_offer["version"]})
    assert result.status_code == 201 and result.json()["slot"]["id"] == targets[1], result.text
    assert result.json()["token_number"] == receipt.json()["token_number"] + 1
    mobile_push_worker.dispatch_push(app.state.engine, app.state.secret)
    assert len(sends) == 1
