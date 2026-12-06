import json
from pathlib import Path
from typing import Any

import pytest

from app.main import app

BASELINE_PATH = Path(__file__).resolve().parents[2] / "docs" / "openapi.draft.json"


def body_shape(schema: dict[str, Any], document: dict[str, Any]) -> dict[str, Any]:
    """Resolve component names and compare fields, requiredness and container types."""
    if "$ref" in schema:
        target = document
        for part in schema["$ref"].removeprefix("#/").split("/"):
            target = target[part]
        return body_shape(target, document)
    if "properties" in schema:
        return {
            "properties": {name: body_shape(value, document)
                           for name, value in schema["properties"].items()},
            "required": set(schema.get("required", [])),
        }
    if "items" in schema:
        return {"items": body_shape(schema["items"], document)}
    if "anyOf" in schema:
        return {"anyOf": [body_shape(option, document) for option in schema["anyOf"]]}
    if "const" in schema:
        return {"const": schema["const"]}
    return {key: schema[key] for key in ("type", "format", "enum") if key in schema}


def json_body(container: dict[str, Any], document: dict[str, Any]) -> dict[str, Any]:
    return body_shape(container["content"]["application/json"]["schema"], document)


@pytest.mark.parametrize(("method", "path"), [
    ("post", "/auth/register"),
    ("post", "/auth/login"),
    ("post", "/auth/verify-otp"),
    ("get", "/tenants"),
    ("post", "/tenants"),
])
def test_implemented_operation_matches_approved_openapi(method: str, path: str) -> None:
    baseline = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))
    generated = app.openapi()
    api_prefix = baseline["servers"][0]["url"]
    expected = baseline["paths"][path][method]
    actual = generated["paths"][f"{api_prefix}{path}"][method]

    assert actual["operationId"] == expected["operationId"]
    expected_security = expected.get("security", baseline.get("security", []))
    actual_security = actual.get("security", generated.get("security", []))
    assert actual_security == expected_security
    if expected_security:
        assert generated["components"]["securitySchemes"]["session"] == (
            baseline["components"]["securitySchemes"]["session"]
        )

    expected_request = expected.get("requestBody")
    actual_request = actual.get("requestBody")
    if expected_request is None:
        assert actual_request is None
    else:
        assert actual_request is not None
        assert actual_request.get("required", False) == expected_request.get("required", False)
        assert json_body(actual_request, generated) == json_body(expected_request, baseline)

    actual_success = {key for key in actual["responses"] if key.startswith("2")}
    expected_success = {key for key in expected["responses"] if key.startswith("2")}
    assert actual_success == expected_success
    for code in expected_success:
        assert json_body(actual["responses"][code], generated) == json_body(
            expected["responses"][code], baseline,
        )


def test_create_tenant_schema_defaults_timezone_only_in_request() -> None:
    schemas = app.openapi()["components"]["schemas"]
    assert schemas["CreateTenant"]["properties"]["timezone"]["default"] == "Asia/Kolkata"
    assert "timezone" not in schemas["CreateTenant"]["required"]
    assert "timezone" in schemas["TenantResponse"]["required"]
