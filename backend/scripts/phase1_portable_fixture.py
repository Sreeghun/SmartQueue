"""Synthetic application fixture for the test-only native logical restore drill."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import sys
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

BOOKINGS = "/api/v1/schedule/bookings"
RECEPTION_BOOKINGS = "/api/v1/schedule/reception-bookings"
CATALOG = "/api/v1/schedule/catalog"
SESSIONS = "/api/v1/queue/sessions"
OTP = "640625"


class FixtureError(Exception):
    pass


def require(ready, message: str) -> None:
    if not ready:
        raise FixtureError(message)


def validate_url(value: str, database: str):
    from sqlalchemy.engine import make_url

    parsed = make_url(value)
    require(
        (parsed.drivername, parsed.host, parsed.username, parsed.database)
        == ("postgresql+psycopg", "127.0.0.1", "wf_recovery", database)
        and parsed.port is not None and 32768 <= parsed.port <= 65535
        and re.fullmatch(r"[0-9a-fA-F]{24,128}", parsed.password or "") is not None
        and not parsed.query,
        "Refusing a URL outside the disposable recovery fixture allowlist.",
    )
    return parsed


def state_path(value: Path) -> Path:
    # The orchestrator owns the private temporary directory and deletes it.
    require(value.is_absolute() and value.name == "fixture.json" and value.parent.parent == Path("/tmp")
            and value.parent.name.startswith("wf-portable."),
            "Receipt path must be /tmp/wf-portable.*/fixture.json.")
    parent = value.parent.lstat()
    require(stat.S_ISDIR(parent.st_mode) and stat.S_IMODE(parent.st_mode) == 0o700
            and parent.st_uid == os.getuid(), "Receipt directory must be private and owned by this user.")
    return value


def write_state(path: Path, value: dict) -> None:
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), "w") as file:
        json.dump(value, file, separators=(",", ":"))


def read_state(path: Path) -> dict:
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "r") as file:
        found = os.fstat(file.fileno())
        require(stat.S_ISREG(found.st_mode) and stat.S_IMODE(found.st_mode) == 0o600
                and found.st_uid == os.getuid() and 0 < found.st_size <= 8192,
                "Receipt must be a private, bounded regular file.")
        result = json.load(file)
        require(result["format"] == 1, "Unexpected fixture receipt version.")
        return result


@contextmanager
def application(url: str):
    from fastapi.testclient import TestClient
    from app.main import app

    os.environ["DATABASE_URL"] = url
    with TestClient(app, client=("127.0.0.1", 41000), raise_server_exceptions=False) as client:
        yield client


def call(client, method: str, path: str, status: int, **details):
    response = client.request(method, path, **details)
    if response.status_code != status:
        # Do not echo bodies, URLs, auth details or connection settings.
        raise FixtureError(f"Synthetic {method} expected HTTP {status}, got HTTP {response.status_code}.")
    return response.json()


def keyed(headers: dict) -> dict:
    return headers | {"Idempotency-Key": uuid4().hex}


def register(client) -> dict:
    challenge = call(client,"POST","/api/v1/auth/register",202,json={
        "channel":"email","identifier":f"wf-portable-{uuid4().hex}@example.com",
    })
    session = call(client,"POST","/api/v1/auth/verify-otp",200,json={
        "challenge_id":challenge["challenge_id"],"code":OTP,
    })
    return {"Authorization":"Bearer " + session["access_token"]}


def digest(value) -> str:
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(",",":")).encode()).hexdigest()


def views(client, record: dict) -> dict:
    tenant, staff, customer, queue = (record[key] for key in ("tenant","staff","customer","queue"))
    return {
        "customer":call(client,"GET",BOOKINGS,200,headers=customer),
        "staff":call(client,"GET",RECEPTION_BOOKINGS,200,headers=staff),
        "queue":call(client,"GET",SESSIONS,200,headers=staff),
        "tickets":call(client,"GET",f"{SESSIONS}/{queue}/tokens",200,headers=staff),
        "catalog":call(client,"GET",CATALOG,200,params={"tenant_id":tenant}),
    }


def seed_business(client, name: str) -> dict:
    owner, customer = register(client), register(client)
    tenant = call(client,"POST","/api/v1/tenants",201,headers=owner,json={
        "name":name,"slug":"wf-portable-"+uuid4().hex,"category":"salon","timezone":"UTC",
    })["id"]
    staff = owner | {"X-Tenant-ID":tenant}
    service = call(client,"POST","/api/v1/services",201,headers=staff,json={
        "name":"Synthetic appointment","duration_min":30,"capacity":1,
    })
    professional = call(client,"POST","/api/v1/schedule/professionals",201,headers=staff,json={
        "name":"Synthetic professional","specialty":"Consultation",
    })
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=12,minute=0,second=0,microsecond=0)
    booked_slot, spare = [call(client,"POST","/api/v1/schedule/slots",201,headers=staff,json={
        "service_id":service["id"],"professional_id":professional["id"],"starts_at":at.isoformat(),
        "buffer_min":0,"allocation":"appointment","published":True,
    })["id"] for at in (start,start+timedelta(hours=1))]
    booking = call(client,"POST",BOOKINGS,201,headers=keyed(customer),json={"slot_id":booked_slot})
    queue = call(client,"POST",SESSIONS,201,headers=staff,json={"service_id":service["id"]})
    ticket = call(client,"POST",f"{SESSIONS}/{queue['id']}/tokens",201,headers=keyed(staff))
    record = {"tenant":tenant,"staff":staff,"customer":customer,"queue":queue["id"],"spare":spare}
    snapshot = views(client,record)
    require(snapshot["staff"] == [booking] and snapshot["customer"] == [booking]
            and booking["status"] == "confirmed", "Synthetic booking did not match both application views.")
    require(len(snapshot["queue"]) == 1 and snapshot["queue"][0]["id"] == queue["id"]
            and snapshot["queue"][0]["status"] == "open"
            and len(snapshot["tickets"]) == 1 and snapshot["tickets"][0]["id"] == ticket["id"]
            and snapshot["tickets"][0]["status"] == "waiting",
            "Synthetic queue and ticket were not visible to their staff account.")
    require([row["id"] for row in snapshot["catalog"]] == [spare], "Expected exactly one spare catalog slot.")
    return record | {"views":digest(snapshot),"booking":digest(booking)}


def verify_business(client, record: dict, other: dict, *, book_spare: bool = False) -> None:
    before = views(client,record)
    require(digest(before) == record["views"], "Application booking, queue or catalog recovery snapshot changed.")
    require(call(client,"GET",CATALOG,200,params={"tenant_id":other["tenant"]}) == [],
            "Unexpected neighboring business in scoped public catalog.")
    call(client,"GET",RECEPTION_BOOKINGS,404,headers=record["staff"] | {"X-Tenant-ID":other["tenant"]})
    if not book_spare:
        return
    created = call(client,"POST",BOOKINGS,201,headers=keyed(record["customer"]),json={"slot_id":record["spare"]})
    after = views(client,record)
    old = before["customer"][0]
    require(digest(old) == record["booking"] and created["id"] != old["id"]
            and created["token_number"] != old["token_number"]
            and created["slot"]["id"] == record["spare"] and created["status"] == "confirmed",
            "Neighbor did not issue a new distinct confirmed booking.")
    expected = [created,old]
    require(after["customer"] == expected and after["staff"] == expected and not after["catalog"]
            and after["queue"] == before["queue"] and after["tickets"] == before["tickets"],
            "Neighbor booking did not preserve its prior scoped appointment and queue.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("seed","verify"))
    parser.add_argument("receipt",type=Path)
    args = parser.parse_args()
    try:
        require(os.environ.get("SMARTQUEUE_ENV") == "test" and os.environ.get("WINTERFELL_PORTABLE_FIXTURE") == "1",
                "Synthetic logical fixture requires test mode and explicit opt-in.")
        require(len(os.environ.get("SMARTQUEUE_SECRET","")) >= 32, "Use a synthetic test secret.")
        current = os.environ.get("DATABASE_URL","")
        neighbor = os.environ.get("WINTERFELL_PORTABLE_NEIGHBOR_URL","")
        selected = validate_url(current,"wf_source" if args.action == "seed" else "wf_restored")
        adjacent = validate_url(neighbor,"wf_neighbor")
        require(selected.port != adjacent.port and selected.password != adjacent.password,
                "Fixture endpoints must use distinct loopback ports and credentials.")
        path = state_path(args.receipt)
        os.environ.update(SMARTQUEUE_ENABLE_MOCK_OTP="true",SMARTQUEUE_MOCK_OTP_CODE=OTP)
        sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
        if args.action == "seed":
            require(not os.path.lexists(path), "Refusing an existing fixture receipt.")
            with application(current) as client:
                source = seed_business(client,"Synthetic recovery source")
            with application(neighbor) as client:
                other = seed_business(client,"Synthetic recovery neighbor")
            require(source["tenant"] != other["tenant"], "Synthetic tenant identities unexpectedly match.")
            write_state(path,{"format":1,"source":source,"neighbor":other})
            print(json.dumps({"fixture_seeded":True,"isolated_businesses":2}))
        else:
            state = read_state(path)
            with application(current) as client:
                verify_business(client,state["source"],state["neighbor"])
            with application(neighbor) as client:
                verify_business(client,state["neighbor"],state["source"],book_spare=True)
            print(json.dumps({"restored_application_receipts_match":True,"neighbor_preserved":True,
                              "neighbor_new_booking":True}))
        return 0
    except Exception as error:
        # Avoid leaking SQL diagnostics or authentication values even if setup fails.
        reason = str(error) if isinstance(error, FixtureError) else type(error).__name__
        print(f"Synthetic fixture could not complete: {reason}",file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
