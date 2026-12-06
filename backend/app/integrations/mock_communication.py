"""Network-free WhatsApp and voice mocks for local development and tests."""

from dataclasses import dataclass
from uuid import NAMESPACE_URL, uuid5

from ..environment import runtime_environment
from .communication import (
    Channel,
    CommunicationUnavailable,
    DeliveryReceipt,
    DeliveryRequest,
)


@dataclass(frozen=True, slots=True)
class _MockAdapter:
    unavailable: bool = False

    def __post_init__(self) -> None:
        if runtime_environment() == "production":
            raise RuntimeError("Mock communication adapters require development or test mode.")

    def _deliver(self, request: DeliveryRequest, channel: Channel) -> DeliveryReceipt:
        if self.unavailable:
            raise CommunicationUnavailable(f"Mock {channel} adapter unavailable")
        operation = f"smartqueue/mock/{channel}/{request.tenant_id}/{request.operation_id}"
        return DeliveryReceipt(channel, f"mock-{channel}-{uuid5(NAMESPACE_URL, operation)}")


class MockWhatsAppAdapter(_MockAdapter):
    __slots__ = ()

    def deliver(self, request: DeliveryRequest) -> DeliveryReceipt:
        return self._deliver(request, "whatsapp")


class MockVoiceAdapter(_MockAdapter):
    __slots__ = ()

    def deliver(self, request: DeliveryRequest) -> DeliveryReceipt:
        return self._deliver(request, "voice")
