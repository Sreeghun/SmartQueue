import json
from pathlib import Path

from app.main import app

GROUPS_PATH = "/api/v1/schedule/booking-groups"
DRAFT_PATH = Path(__file__).resolve().parents[2] / "docs" / "group-booking.openapi.draft.json"


def test_group_booking_matches_openapi_draft() -> None:
    draft = json.loads(DRAFT_PATH.read_text(encoding="utf-8"))
    generated = app.openapi()
    routes = {path: methods for path, methods in generated["paths"].items()
              if path == GROUPS_PATH or path.startswith(GROUPS_PATH + "/")}
    assert routes == draft["paths"]
    for category, components in draft["components"].items():
        for name, definition in components.items():
            assert generated["components"][category][name] == definition

    checkout = routes[GROUPS_PATH]["post"]
    assert {parameter["name"] for parameter in checkout["parameters"] if parameter["required"]} == {
        "Idempotency-Key",
    }
    for methods in routes.values():
        for operation in methods.values():
            assert operation["security"] == [{"session": []}]
