"""Verify security declarations and synthetic fixture shapes for the API baseline."""

import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[1]
DOCUMENT = json.loads((ROOT / "docs/openapi.draft.json").read_text(encoding="utf-8"))
FIXTURES = json.loads(
    (ROOT / "qa/fixtures/mock_contract.json").read_text(encoding="utf-8")
)
OPERATIONS = {
    operation["operationId"]: operation
    for methods in DOCUMENT["paths"].values()
    for operation in methods.values()
}


class ContractTests(unittest.TestCase):
    def test_mock_fixtures_conform_to_declared_schemas(self):
        for name, example in FIXTURES.items():
            with self.subTest(schema=name):
                schema = {
                    "components": DOCUMENT["components"],
                    "$ref": f"#/components/schemas/{name}",
                }
                Draft202012Validator(schema, format_checker=FormatChecker()).validate(example)

    def test_public_display_example_contains_only_display_fields(self):
        payload = FIXTURES["QueueEvent"]["payload"]
        self.assertEqual(set(payload), {"display_number", "counter"})

    def test_ordinary_session_and_ai_credentials_are_distinct(self):
        for operation_id in ("toolBookToken", "toolCheckQueue", "toolCancelToken"):
            with self.subTest(operation=operation_id):
                self.assertEqual(OPERATIONS[operation_id]["security"], [{"tool": []}])
        for operation_id in ("listTenants", "getQueue", "createToken", "changeToken"):
            with self.subTest(operation=operation_id):
                self.assertEqual(OPERATIONS[operation_id]["security"], [{"session": []}])

    def test_tenant_scoped_session_routes_require_tenant_header(self):
        for operation_id in ("listServices", "getQueue", "createToken", "changeToken"):
            with self.subTest(operation=operation_id):
                parameters = OPERATIONS[operation_id]["parameters"]
                self.assertTrue(any(
                    item["name"] == "X-Tenant-ID"
                    and item["in"] == "header"
                    and item["required"]
                    for item in parameters
                ))

    def test_error_responses_reference_shared_error_shape(self):
        for operation_id, operation in OPERATIONS.items():
            for status in ("401", "403", "404", "409", "422", "429"):
                with self.subTest(operation=operation_id, status=status):
                    entity = operation["responses"][status]["content"]["application/json"]
                    self.assertEqual(entity["schema"]["$ref"], "#/components/schemas/Error")


if __name__ == "__main__":
    unittest.main()
