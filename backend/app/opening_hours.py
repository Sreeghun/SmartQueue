"""Validation shared by public business and branch opening hours."""
from typing import Annotated

from pydantic import AfterValidator, Field, StringConstraints, model_validator

from .schemas import ApiSchema


ClockText = Annotated[str, StringConstraints(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]


class OpeningInterval(ApiSchema):
    weekday: int = Field(ge=0, le=6, strict=True)  # Monday = 0
    opens_at: ClockText
    closes_at: ClockText

    @model_validator(mode="after")
    def check_order(self) -> "OpeningInterval":
        if self.opens_at >= self.closes_at:
            raise ValueError("Opening time must be before closing time on the same day.")
        return self



def sort_opening_hours(hours: list[OpeningInterval]) -> list[OpeningInterval]:
    if len({entry.weekday for entry in hours}) != len(hours):
        raise ValueError("Only one interval per weekday can be published.")
    return sorted(hours, key=lambda entry: entry.weekday)


OpeningHours = Annotated[list[OpeningInterval], Field(max_length=7), AfterValidator(sort_opening_hours)]
