"""Public catalog locality search matches only business-published profile text."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import Tenant
from test_schedule_api import schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def test_catalog_locality_filters_before_limit_and_preserves_public_visibility(schedule_client: TestClient) -> None:
    client = schedule_client
    start = datetime.now(UTC) + timedelta(days=1)
    marker = uuid4().hex
    created: list[tuple[str, str]] = []
    for offset, locality, published, suspended in (
        (0, "RiverQYTown", True, False),
        (1, None, True, False),
        (2, "River%_Town", False, False),
        (3, "River%_Town", True, True),
        (4, "North River%_Town", True, False),
    ):
        owner, ids = setup(client)
        tenant_id = owner["X-Tenant-ID"]
        if locality is not None:
            profile = client.post("/api/v1/businesses/profile", headers=owner,
                                  json={"description": "Synthetic profile", "locality": locality + marker})
            assert profile.status_code == 200, profile.text
        response = client.post("/api/v1/schedule/slots", headers=owner, json=ids | {
            "starts_at": (start + timedelta(hours=offset)).isoformat(),
            "published": published,
        })
        assert response.status_code == 201, response.text
        created.append((tenant_id, response.json()["id"]))
        if suspended:
            with Session(client.app.state.engine) as db, db.begin():
                db.execute(update(Tenant).where(Tenant.id == UUID(tenant_id)).values(status="suspended"))

    url = "/api/v1/schedule/catalog"
    filters = {"limit": 1, "one_per_business": "true", "from_time": start.isoformat(),
               "until_time": (start + timedelta(hours=5)).isoformat()}
    match = client.get(url, params=filters | {"locality": f"  rIVer%_tOwn{marker}  ", "service": "synthetic"})
    assert match.status_code == 200, match.text
    assert [(r["tenant_id"], r["id"]) for r in match.json()] == [created[-1]]
    assert "locality" not in match.json()[0]  # Filter changes selection, not the public data shape.
    assert client.get(url, params=filters | {"locality": "River%_Town" + marker, "service": "missing"}).json() == []
    assert client.get(url, params=filters | {"locality": "River%_Town" + marker, "tenant_id": created[0][0]}).json() == []
    absent = filters | {"tenant_id": created[1][0]}
    assert [r["id"] for r in client.get(url, params=absent | {"locality": "  "}).json()] == [created[1][1]]
    assert client.get(url, params=absent | {"locality": "River"}).json() == []
    for invalid in (" " * 201, "place\x00"):
        assert client.get(url, params=filters | {"locality": invalid}).status_code == 422
