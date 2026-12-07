from datetime import UTC, datetime, timedelta

from app.scheduling import ForecastItem, deadline_risk, forecast, overlaps

BASE = datetime(2026, 1, 1, 13, tzinfo=UTC)


def at(minutes: int) -> datetime:
    return BASE + timedelta(minutes=minutes)


def test_overrun_propagates_without_rewriting_booked_time() -> None:
    items = [ForecastItem("a", at(0), 30, 5, at(0), at(45)),
             ForecastItem("b", at(30), 30, 5), ForecastItem("c", at(60), 30, 5)]
    result = forecast(items, at(25))
    assert result["b"].start == at(45)
    assert result["b"].finish == at(75)
    assert result["c"].start == at(75)
    assert items[1].start == at(30)
    assert deadline_risk(result["b"], at(60)) == "at_risk"


def test_buffer_can_absorb_overrun() -> None:
    result = forecast([ForecastItem("a", at(0), 30, 5, at(0), at(35)),
                       ForecastItem("b", at(45), 30, 5)], at(20))
    assert result["b"].start == at(45)
    assert result["b"].finish == at(75)
    assert deadline_risk(result["b"], at(77)) == "tight"
    assert deadline_risk(result["b"], at(90)) == "on_track"
    assert deadline_risk(result["b"], None) == "none"


def test_half_open_intervals_and_overlapping_buffers() -> None:
    assert not overlaps(at(0), at(30), at(30), at(60))
    assert overlaps(at(0), at(40), at(30), at(60))
    assert not overlaps(at(40), at(60), at(0), at(30))


def test_serving_priority_and_elapsed_time() -> None:
    result = forecast([ForecastItem("later", at(30), 30),
                       ForecastItem("active", at(0), 30, 5, at(0), at(30))], at(50))
    assert result["later"].start == at(50)
    assert result["later"].upper_finish == at(85)


def test_generate_working_intervals_respects_breaks_buffers_and_walk_ins() -> None:
    from datetime import date, time
    from zoneinfo import ZoneInfo

    from app.scheduling import generate_intervals

    result = generate_intervals(date(2026, 12, 7), date(2026, 12, 9), time(9), time(12), {0, 2},
                                ZoneInfo("Asia/Kolkata"), 30, 10, time(10, 20), time(10, 40), 2)
    assert len(result) == 8
    assert result[0] == (datetime(2026, 12, 7, 3, 30, tzinfo=UTC),
                         datetime(2026, 12, 7, 4, 10, tzinfo=UTC), "appointment")
    assert [row[2] for row in result] == ["appointment", "walk_in"] * 4
    assert result[2][0] == datetime(2026, 12, 7, 5, 10, tzinfo=UTC)
    assert result[4][0].day == 9
    assert all(end - start == timedelta(minutes=40) for start, end, _ in result)


def test_generate_rejects_invalid_ranges_and_dst() -> None:
    from datetime import date, time
    from zoneinfo import ZoneInfo

    import pytest

    from app.scheduling import generate_intervals

    with pytest.raises(ValueError, match="31 days"):
        generate_intervals(date(2026, 1, 1), date(2026, 2, 2), time(9), time(17), {0}, ZoneInfo("UTC"), 30, 10)
    with pytest.raises(ValueError, match="both break"):
        generate_intervals(date(2026, 1, 1), date(2026, 1, 1), time(9), time(17), {3}, ZoneInfo("UTC"), 30, 10, time(13))
    with pytest.raises(ValueError, match="ambiguous or nonexistent"):
        generate_intervals(date(2026, 3, 8), date(2026, 3, 8), time(2, 30), time(5), {6},
                           ZoneInfo("America/New_York"), 30, 10)
    with pytest.raises(ValueError, match="500"):
        generate_intervals(date(2026, 1, 1), date(2026, 1, 2), time(0), time(23), {3, 4}, ZoneInfo("UTC"), 1, 0)
