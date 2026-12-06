from uuid import UUID

import pytest

from app.integrations.communication import CommunicationUnavailable, DeliveryRequest
from app.integrations.mock_communication import MockVoiceAdapter, MockWhatsAppAdapter

TENANT = UUID(int=1)
OPERATION = UUID(int=2)
REQUEST = DeliveryRequest(TENANT, OPERATION, "synthetic-recipient", "Synthetic content")


@pytest.mark.parametrize("adapter", [MockWhatsAppAdapter(), MockVoiceAdapter()])
def test_mock_is_repeatable_and_scoped(
    adapter: MockWhatsAppAdapter | MockVoiceAdapter,
) -> None:
    receipt = adapter.deliver(REQUEST)
    assert receipt.provider_id.startswith(f"mock-{receipt.channel}-")
    assert receipt == type(adapter)().deliver(REQUEST)
    assert receipt != adapter.deliver(
        DeliveryRequest(UUID(int=3), OPERATION, REQUEST.destination, REQUEST.content)
    )
    assert receipt != adapter.deliver(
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
