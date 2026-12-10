from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.platform_admin_metrics import BusinessActivity, BusinessActivityKind, BusinessFunnel, business_funnel

BEGIN = datetime(2032, 2, 28, 18, 30, tzinfo=UTC)
END = BEGIN + timedelta(days=1)
REGISTER, SUBMIT, APPROVE, ACTIVATE = tuple(BusinessActivityKind)


def activity(*steps):
    business = uuid4()
    return [BusinessActivity(business, kind, BEGIN + timedelta(seconds=second)) for kind, second in steps]


def test_funnel_counts_only_ordered_unique_businesses_registered_in_reporting_window():
    complete = activity((REGISTER, 0), (SUBMIT, 1), (APPROVE, 2), (ACTIVATE, 3), (ACTIVATE, 5))
    events = [
        *complete, *complete,
        *activity((REGISTER, -1), (REGISTER, 4), (SUBMIT, 10)),
        *activity((REGISTER, 4), (SUBMIT, 1), (APPROVE, 7)),
        *activity((REGISTER, 3), (SUBMIT, 4), (APPROVE, 2), (ACTIVATE, 7)),
        *activity((REGISTER, 3), (SUBMIT, 4), (APPROVE, 5), (ACTIVATE, 4)),
        *activity((REGISTER, 3), (SUBMIT, 4), (APPROVE, 5), (ACTIVATE, 86_400)),
        *activity((REGISTER, 86_400), (SUBMIT, 86_400)),
        *activity((SUBMIT, 3), (APPROVE, 4), (ACTIVATE, 5)),
    ]
    assert business_funnel(reversed(events), BEGIN, END) == BusinessFunnel(5, 4, 3, 1)


def test_funnel_allows_same_instant_for_distinct_ordered_steps_and_empty_results():
    events = activity((REGISTER, 7), (SUBMIT, 7), (APPROVE, 7), (ACTIVATE, 7))
    assert business_funnel(events, BEGIN, END) == BusinessFunnel(1, 1, 1, 1)
    assert business_funnel([], BEGIN, END) == BusinessFunnel(0, 0, 0, 0)


@pytest.mark.parametrize(("start", "end"), [
    (END, BEGIN),
    (BEGIN, BEGIN),
    (BEGIN.replace(tzinfo=None), END),
    (BEGIN, END.astimezone(ZoneInfo("Asia/Kolkata"))),
])
def test_invalid_reporting_ranges_are_rejected(start, end):
    with pytest.raises(ValueError, match="UTC reporting range"):
        business_funnel([], start, end)


def test_non_utc_activity_is_rejected_rather_than_silently_counted():
    events = [BusinessActivity(uuid4(), REGISTER, BEGIN.replace(tzinfo=None))]
    with pytest.raises(ValueError, match="UTC business activity"):
        business_funnel(events, BEGIN, END)
