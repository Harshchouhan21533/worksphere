from datetime import datetime, timezone
from io import StringIO

import pytest

from worksphere_analytics.streaming import summarize_csv


def test_streaming_summary_calculates_metrics() -> None:
    source = StringIO(
        "status,created_at,updated_at,due_at\n"
        "DONE,2026-01-08T00:00:00Z,2026-01-09T00:00:00Z,\n"
        "TODO,2026-01-08T00:00:00Z,2026-01-08T00:00:00Z,2026-01-09T00:00:00Z\n"
    )

    report = summarize_csv(source, as_of=datetime(2026, 1, 10, tzinfo=timezone.utc))

    assert report["total"] == 2
    assert report["completed"] == 1
    assert report["overdue"] == 1
    assert report["average_cycle_hours"] == 24.0


def test_streaming_summary_rejects_missing_columns_or_values() -> None:
    with pytest.raises(ValueError, match="must include"):
        summarize_csv(StringIO("title\none\n"))
    with pytest.raises(ValueError, match="missing a required value"):
        summarize_csv(StringIO("status,created_at,updated_at\nTODO,,2026-01-01\n"))