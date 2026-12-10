import re
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AwareDatetime, BaseModel, ConfigDict, EmailStr, Field, PlainSerializer, TypeAdapter, field_validator, model_validator

Role = Literal["owner", "manager", "receptionist", "counter_staff"]
EMAIL_ADAPTER: TypeAdapter[str] = TypeAdapter(EmailStr)


def _utc_wire_timestamp(value: datetime) -> datetime:
    return value.astimezone(UTC)


# Preserve Python values/instants while giving scheduling clients one JSON form.
UtcTimestamp = Annotated[AwareDatetime, PlainSerializer(_utc_wire_timestamp, return_type=datetime, when_used="json")]


class ApiSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Error(ApiSchema):
    code: str
    message: str
    request_id: str


class Identity(ApiSchema):
    channel: Literal["email", "sms"]
    identifier: str = Field(min_length=1, max_length=254, repr=False)

    @model_validator(mode="after")
    def normalize_identifier(self) -> "Identity":
        if self.channel == "email":
            self.identifier = EMAIL_ADAPTER.validate_python(self.identifier).casefold()
        elif not re.fullmatch(r"\+[1-9][0-9]{7,14}", self.identifier):
            raise ValueError("Use an E.164 phone number")
        return self


class Verify(ApiSchema):
    challenge_id: UUID
    code: str = Field(pattern=r"^[0-9]{6}$", repr=False)


class Challenge(ApiSchema):
    challenge_id: UUID
    expires_at: datetime
    resend_after: datetime


class SessionResponse(ApiSchema):
    access_token: str = Field(repr=False)
    token_type: Literal["Bearer"]
    expires_at: datetime
    user_id: UUID


class WebSessionResponse(ApiSchema):
    user_id: UUID
    session_id: UUID  # non-secret reference bound to the HttpOnly credential
    expires_at: UtcTimestamp
    can_use_operations: bool
    can_use_queue: bool


class SessionSummary(ApiSchema):
    session_id: UUID
    created_at: datetime
    expires_at: UtcTimestamp
    current: bool


class CreateTenant(ApiSchema):
    name: str = Field(min_length=1, max_length=160)
    slug: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    category: str = Field(min_length=1, max_length=80)
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=128)

    @field_validator("name", "category", mode="before")
    @classmethod
    def trim(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("timezone")
    @classmethod
    def verify_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Use an IANA timezone") from exc
        return value


class TenantResponse(CreateTenant):
    id: UUID
    timezone: str = Field(min_length=1, max_length=128)
    status: Literal["active", "pending", "suspended"]
    role: Role
    model_config = ConfigDict(from_attributes=True, extra="forbid")


class TenantPage(ApiSchema):
    items: list[TenantResponse]
    next_cursor: str | None


MAX_SERVICE_PRICE_MINOR = 100_000_000
ServicePriceMinor = Annotated[int, Field(ge=0, le=MAX_SERVICE_PRICE_MINOR, strict=True)]


class CreateService(ApiSchema):
    name: str = Field(min_length=1, max_length=160)
    duration_min: int = Field(ge=1, le=2147483647, strict=True)
    capacity: int = Field(ge=1, le=2147483647, strict=True)
    price_minor: ServicePriceMinor | None = None

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


ServiceMode = Literal["hybrid", "appointment_only", "queue_only"]


class ServiceResponse(CreateService):
    id: UUID
    active: bool
    mode: ServiceMode
    mode_version: int
    price_version: int
    model_config = ConfigDict(from_attributes=True, extra="forbid")


class ServicePage(ApiSchema):
    items: list[ServiceResponse]
    next_cursor: str | None
