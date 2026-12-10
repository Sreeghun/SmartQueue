"""Resolve one public discovery cutoff in each candidate business's timezone."""
from datetime import UTC, date, datetime, time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


MAX_FINISH_CANDIDATES = 240
MAX_FINISH_PROVIDER_ROWS = 800


def finish_cutoffs(day: date, clock: str, timezones: set[str]) -> dict[str, datetime]:
    """Return unique civil-time instants; invalid, skipped and repeated times are not matches."""
    local = datetime.combine(day, time.fromisoformat(clock))
    result = {}
    for timezone in timezones:
        try:
            zone = ZoneInfo(timezone)
            fold_a = local.replace(tzinfo=zone, fold=0)
            fold_b = local.replace(tzinfo=zone, fold=1)
            if fold_a.utcoffset() != fold_b.utcoffset():
                continue
            instant = fold_a.astimezone(UTC)
            if instant.astimezone(zone).replace(tzinfo=None) == local:
                result[timezone] = instant
        except (ZoneInfoNotFoundError, ValueError, OverflowError):
            continue
    return result
