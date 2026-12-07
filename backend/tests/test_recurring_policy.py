from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from app.recurring import RecurringPolicy, plan_rolling


def policy(**kwargs: object) -> RecurringPolicy:
    return RecurringPolicy.model_validate({"first_date": "2026-12-07", "opens": "09:00",
        "closes": "12:00", "weekdays": [0, 1, 2, 3, 4], "break_start": "10:00",
        "break_end": "10:30", "buffer_min": 0, "walk_in_every": 2, "horizon_days": 7,
        **kwargs})


def test_rolling_dates_walk_in_and_closure() -> None:
    zone = ZoneInfo("Asia/Kolkata")
    now = datetime(2026, 12, 7, 3, 45, tzinfo=UTC)
    p = policy(closed_dates=["2026-12-09"])
    rows, skipped = plan_rolling(p, now, zone, 30)
    assert skipped == 0 and len(rows) == 19
    assert all(start > now and start.astimezone(zone).date() != date(2026, 12, 9) for start, _, _ in rows)
    assert rows[0][0].astimezone(zone).time() == time(9, 30)
    assert rows[0][2] == "walk_in"
    assert all(end - start == timedelta(minutes=30) for start, end, _ in rows)
    later, _ = plan_rolling(p, now + timedelta(days=7), zone, 30)
    assert later[-1][0].astimezone(zone).date() == date(2026, 12, 18)


def test_recurring_policy_validation_and_budget() -> None:
    now = datetime(2026, 12, 7, tzinfo=UTC)
    with pytest.raises(ValidationError):
        policy(horizon_days=61)
    with pytest.raises(ValidationError):
        policy(weekdays=[True])
    with pytest.raises(ValidationError):
        policy(price=1)
    with pytest.raises(ValueError, match="15–1440"):
        plan_rolling(policy(), now, ZoneInfo("UTC"), 1)
    with pytest.raises(ValueError, match="No interval"):
        plan_rolling(policy(), now, ZoneInfo("UTC"), 120)
    with pytest.raises(ValueError, match="2,000"):
        plan_rolling(policy(opens="00:00", closes="23:00", weekdays=list(range(7)),
                    horizon_days=60, break_start=None, break_end=None), now, ZoneInfo("UTC"), 15)


def test_dst_transition_is_skipped_not_normalized() -> None:
    p = policy(first_date="2026-03-08", opens="02:30", closes="05:00", weekdays=[0, 6],
               break_start=None, break_end=None)
    now = datetime(2026, 3, 8, 5, 0, tzinfo=UTC)
    rows, skipped = plan_rolling(p, now, ZoneInfo("America/New_York"), 30)
    assert skipped == 1
    assert len(rows) == 5
    assert all(start.astimezone(ZoneInfo("America/New_York")).date() == date(2026, 3, 9)
               for start, _, _ in rows)
