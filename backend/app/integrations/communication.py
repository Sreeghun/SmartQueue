"""Provider-neutral delivery interfaces for internal callers."""

from dataclasses import dataclass, field
from typing import Literal, Protocol
from uuid import UUID

Channel = Literal["whatsapp", "voice"]


@dataclass(frozen=True, slots=True)
class DeliveryRequest:
    tenant_id: UUID
    operation_id: UUID
    destination: str = field(repr=False)
    content: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class DeliveryReceipt:
    channel: Channel
    provider_id: str


class CommunicationUnavailable(RuntimeError):
    """Retryable provider failure."""


class CommunicationAdapter(Protocol):
    def deliver(self, request: DeliveryRequest) -> DeliveryReceipt: ...
