from datetime import datetime, timezone

from worksphere_analytics.metrics import project_health, workload


def test_project_health_counts_overdue_and_cycle_time() -> None:
    now = datetime(2026, 1, 10, tzinfo=timezone.utc)
    tasks = [
        {
            "status": "DONE",
            "createdAt": datetime(2026, 1, 8, tzinfo=timezone.utc),
            "updatedAt": datetime(2026, 1, 9, tzinfo=timezone.utc),
            "dueAt": datetime(2026, 1, 7, tzinfo=timezone.utc),
        },
        {
            "status": "IN_PROGRESS",
            "createdAt": datetime(2026, 1, 8, tzinfo=timezone.utc),
            "updatedAt": datetime(2026, 1, 8, tzinfo=timezone.utc),
            "dueAt": datetime(2026, 1, 9, tzinfo=timezone.utc),
        },
    ]

    result = project_health(tasks, as_of=now)

    assert result == {
        "total": 2,
        "completed": 1,
        "overdue": 1,
        "completion_rate": 0.5,
        "average_cycle_hours": 24.0,
        "health": "at_risk",
    }


def test_empty_project_is_safe_and_workload_groups_unassigned() -> None:
    assert project_health([])["health"] == "healthy"
    assert workload([{"assigneeId": None}, {"assigneeId": "user-1"}]) == {
        "unassigned": 1,
        "user-1": 1,
    }