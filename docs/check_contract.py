"""Check local schema references and required API operations in the review draft."""
import json
from pathlib import Path

from jsonschema import Draft202012Validator


def check_references(node, document):
    if isinstance(node, list):
        for item in node:
            check_references(item, document)
    elif isinstance(node, dict):
        if "$ref" in node:
            target = document
            reference = node["$ref"]
            assert reference.startswith("#/"), reference
            for part in reference[2:].split("/"):
                target = target[part]
        for value in node.values():
            check_references(value, document)


def main():
    contract_path = Path(__file__).with_name("openapi.draft.json")
    document = json.loads(contract_path.read_text(encoding="utf-8"))
    assert document["openapi"] == "3.1.0"
    check_references(document, document)
    for schema in document["components"]["schemas"].values():
        Draft202012Validator.check_schema(schema)

    operations = {}
    for path, methods in document["paths"].items():
        for method, operation in methods.items():
            operation_id = operation["operationId"]
            assert operation_id not in operations, operation_id
            operations[operation_id] = operation
            expected_errors = {"401", "403", "404", "409", "422", "429"}
            assert expected_errors <= operation["responses"].keys(), (method, path)

    retryable_mutations = (
        "createToken", "changeToken", "callNext", "createAppointment",
        "changeAppointment", "toolBookToken", "toolCancelToken",
    )
    for operation_id in retryable_mutations:
        assert any(
            parameter["name"] == "Idempotency-Key" and parameter["required"]
            for parameter in operations[operation_id]["parameters"]
        ), operation_id
    print(f"Checked {len(operations)} operations and local schema references.")


if __name__ == "__main__":
    main()
