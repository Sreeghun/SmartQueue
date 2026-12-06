from uuid import UUID

import pytest

from app.integrations.communication import CommunicationUnavailable, DeliveryRequest
from app.integrations.mock_communication import MockVoiceAdapter, MockWhatsAppAdapter

TENANT = UUID(int=1)
OPERATION = UUID(int=2)
REQUEST = DeliveryRequest(TENANT, OPERATION, "synthetic-recipient", "Synthetic content")


@pytest.fixture(autouse=True)
def development_runtime(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")


@pytest.mark.parametrize("adapter", [MockWhatsAppAdapter, MockVoiceAdapter])
def test_mock_is_repeatable_and_scoped(
    adapter: type[MockWhatsAppAdapter] | type[MockVoiceAdapter],
) -> None:
    delivery = adapter()
    receipt = delivery.deliver(REQUEST)
    assert receipt.provider_id.startswith(f"mock-{receipt.channel}-")
    assert receipt == adapter().deliver(REQUEST)
    assert receipt != delivery.deliver(
        DeliveryRequest(UUID(int=3), OPERATION, REQUEST.destination, REQUEST.content)
    )
    assert receipt != delivery.deliver(
        DeliveryRequest(TENANT, UUID(int=3), REQUEST.destination, REQUEST.content)
    )


def test_channels_have_distinct_receipts() -> None:
    assert MockWhatsAppAdapter().deliver(REQUEST) != MockVoiceAdapter().deliver(REQUEST)


@pytest.mark.parametrize("adapter", [MockWhatsAppAdapter, MockVoiceAdapter])
def test_mock_failure_raises_redacted_error(
    adapter: type[MockWhatsAppAdapter] | type[MockVoiceAdapter],
) -> None:
    with pytest.raises(CommunicationUnavailable, match="Mock .* adapter unavailable") as error:
        adapter(unavailable=True).deliver(REQUEST)
    assert REQUEST.destination not in str(error.value)
    assert REQUEST.content not in str(error.value)
    assert REQUEST.destination not in repr(REQUEST)
    assert REQUEST.content not in repr(REQUEST)


@pytest.mark.parametrize("adapter", [MockWhatsAppAdapter, MockVoiceAdapter])
@pytest.mark.parametrize("environment", [None, "production", "unknown"])
def test_mock_rejects_production_or_invalid_runtime(
    monkeypatch: pytest.MonkeyPatch,
    adapter: type[MockWhatsAppAdapter] | type[MockVoiceAdapter],
    environment: str | None,
) -> None:
    if environment is None:
        monkeypatch.delenv("SMARTQUEUE_ENV", raising=False)
    else:
        monkeypatch.setenv("SMARTQUEUE_ENV", environment)
    with pytest.raises(RuntimeError, match="SMARTQUEUE_ENV|development or test"):
        adapter()
