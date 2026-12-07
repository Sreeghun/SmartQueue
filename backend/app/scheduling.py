"""Pure scheduling policy; independent of web, database and AI providers."""
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo


@dataclass(frozen=True)
class ForecastItem:
    id: str
    start: datetime
    duration_min: int
    buffer_min: int = 0
    actual_start: datetime | None = None
    expected_end: datetime | None = None


@dataclass(frozen=True)
class Forecast:
    start: datetime
    finish: datetime
    upper_finish: datetime


def forecast(items: list[ForecastItem], now: datetime) -> dict[str, Forecast]:
    """Sequential single-provider projection; keep booked time unchanged.

    Upper estimate includes a configurable buffer, not a statistical guarantee.
    Active service comes first, then appointments ordered by confirmed time.
    """
    result: dict[str, Forecast] = {}
    available = upper_available = now
    for item in sorted(items, key=lambda x: (x.actual_start is None, x.start, x.id)):
        duration = timedelta(minutes=item.duration_min)
        buffer = timedelta(minutes=item.buffer_min)
        if item.actual_start is not None:
            start = item.actual_start
            finish = max(now, item.expected_end or start + duration)
            upper = finish + buffer
        else:
            start = max(item.start, available)
            finish = start + duration
            upper = max(item.start, upper_available) + duration + buffer
        result[item.id] = Forecast(start, finish, upper)
        available = finish
        upper_available = upper
    return result


def deadline_risk(estimate: Forecast, deadline: datetime | None) -> str:
    if deadline is None:
        return "none"
    if estimate.finish > deadline:
        return "at_risk"
    if estimate.upper_finish > deadline:
        return "tight"
    return "on_track"


def overlaps(start: datetime, end: datetime, other_start: datetime, other_end: datetime) -> bool:
    return start < other_end and other_start < end


def generate_intervals(
    first: date, last: date, opens: time, closes: time, weekdays: set[int],
    timezone: ZoneInfo, duration_min: int, buffer_min: int,
    break_start: time | None = None, break_end: time | None = None,
    walk_in_every: int = 0,
) -> list[tuple[datetime, datetime, str]]:
    """Generate bounded, same-day intervals in the business timezone.

    Monday=0. Never silently normalize ambiguous/nonexistent local times.
    """
    if not 0 <= (last - first).days <= 30 or not weekdays or not weekdays <= set(range(7)):
        raise ValueError("Select up to 31 days and at least one weekday.")
    if any(t.tzinfo is not None for t in (opens, closes, break_start, break_end) if t is not None):
        raise ValueError("Enter local clock times without an offset.")
    if opens >= closes or duration_min < 1 or buffer_min < 0 or walk_in_every < 0:
        raise ValueError("Choose valid working hours, duration and buffer.")
    if (break_start is None) != (break_end is None):
        raise ValueError("Provide both break times or neither.")
    if break_start is not None and break_end is not None and not opens <= break_start < break_end <= closes:
        raise ValueError("Break must be within working hours.")

    def local(day: date, clock: time) -> datetime:
        naive = datetime.combine(day, clock)
        a = naive.replace(tzinfo=timezone, fold=0)
        b = naive.replace(tzinfo=timezone, fold=1)
        if a.utcoffset() != b.utcoffset():
            raise ValueError("Working hours contain an ambiguous or nonexistent local time.")
        return a.astimezone(UTC)

    result: list[tuple[datetime, datetime, str]] = []
    step = timedelta(minutes=duration_min + buffer_min)
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        if day.weekday() not in weekdays:
            continue
        windows = [(opens, closes)] if break_start is None or break_end is None else [(opens, break_start), (break_end, closes)]
        count = 0
        for begin, end in windows:
            cursor, stop = local(day, begin), local(day, end)
            # Avoid booking across a daylight-saving transition within a working window.
            if cursor.astimezone(timezone).utcoffset() != stop.astimezone(timezone).utcoffset():
                raise ValueError("Split working hours around the timezone transition.")
            while cursor + step <= stop:
                count += 1
                allocation = "walk_in" if walk_in_every and count % walk_in_every == 0 else "appointment"
                result.append((cursor, cursor + step, allocation))
                if len(result) > 500:
                    raise ValueError("Generate at most 500 intervals per request.")
                cursor += step
    return result
