"""Explicit attestation is not equivalent to a truthy JSON value."""
import pytest
from pydantic import ValidationError

from app.business_verification_api import SubmitRequest


@pytest.mark.parametrize("value", [False, 1, 1.0, "true", None, [], {}])
def test_business_attestation_requires_literal_boolean(value: object) -> None:
    with pytest.raises(ValidationError):
        SubmitRequest.model_validate({"attested": value})


def test_business_attestation_accepts_true() -> None:
    assert SubmitRequest.model_validate({"attested": True}).attested is True
