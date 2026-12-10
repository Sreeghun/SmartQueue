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
    ordered = sorted(hours, key=lambda entry: (entry.weekday, entry.opens_at))
    previous: OpeningInterval | None = None
    per_day = 0
    for entry in ordered:
        if previous is None or previous.weekday != entry.weekday:
            per_day = 1
        else:
            per_day += 1
            if per_day > 2:
                raise ValueError("At most two intervals per weekday can be published.")
            if previous.closes_at > entry.opens_at:
                raise ValueError("Opening hours for a weekday must not overlap.")
        previous = entry
    return ordered


OpeningHours = Annotated[list[OpeningInterval], Field(max_length=14), AfterValidator(sort_opening_hours)]
