from collections import Counter
from datetime import datetime, timezone
from typing import Any


def project_health(tasks: list[dict[str, Any]], *, as_of: datetime | None = None) -> dict[str, Any]:
    now = as_of or datetime.now(timezone.utc)
    total = len(tasks)
    completed = [task for task in tasks if task.get("status") == "DONE"]
    overdue = [
        task for task in tasks
        if task.get("dueAt") is not None
        and task["dueAt"] < now
        and task.get("status") != "DONE"
    ]
    cycle_hours = [
        (task["updatedAt"] - task["createdAt"]).total_seconds() / 3600
        for task in completed
        if task.get("updatedAt") and task.get("createdAt")
    ]
    completion = len(completed) / total if total else 0.0
    health = "at_risk" if overdue or (total >= 3 and completion < 0.35) else "healthy"
    return {
        "total": total,
        "completed": len(completed),
        "overdue": len(overdue),
        "completion_rate": round(completion, 4),
        "average_cycle_hours": round(sum(cycle_hours) / len(cycle_hours), 2) if cycle_hours else None,
        "health": health,
    }


def workload(tasks: list[dict[str, Any]]) -> dict[str, int]:
    return dict(sorted(Counter(task.get("assigneeId") or "unassigned" for task in tasks).items()))