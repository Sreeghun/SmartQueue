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
        if self.opens_at == self.closes_at:
            raise ValueError("Opening and closing times must differ.")
        return self



def clock_minutes(value: str) -> int:
    return int(value[:2]) * 60 + int(value[3:])


def sort_opening_hours(hours: list[OpeningInterval]) -> list[OpeningInterval]:
    ordered = sorted(hours, key=lambda entry: (entry.weekday, entry.opens_at))
    per_day: dict[int, int] = {}
    spans: list[tuple[int, int]] = []
    for entry in ordered:
        per_day[entry.weekday] = per_day.get(entry.weekday, 0) + 1
        if per_day[entry.weekday] > 2:
            raise ValueError("At most two intervals can start per weekday.")
        start = entry.weekday * 1440 + clock_minutes(entry.opens_at)
        end = entry.weekday * 1440 + clock_minutes(entry.closes_at)
        spans.append((start, end if end > start else end + 1440))
    if spans:
        next_starts = [span[0] for span in spans[1:]] + [spans[0][0] + 7 * 1440]
        if any(end > next_start for (_, end), next_start in zip(spans, next_starts, strict=True)):
            raise ValueError("Opening hours must not overlap, including after midnight.")
    return ordered


OpeningHours = Annotated[list[OpeningInterval], Field(max_length=14), AfterValidator(sort_opening_hours)]
