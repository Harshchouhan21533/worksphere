import csv
from datetime import datetime, timezone
from typing import IO, Any


def _date(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed


def summarize_csv(stream: IO[str], *, as_of: datetime | None = None) -> dict[str, Any]:
    now = as_of or datetime.now(timezone.utc)
    reader = csv.DictReader(stream)
    required = {"status", "created_at", "updated_at"}
    if not reader.fieldnames or not required.issubset(reader.fieldnames):
        raise ValueError("CSV must include status, created_at, and updated_at columns")

    total = completed = overdue = 0
    status_counts: dict[str, int] = {}
    cycle_seconds = 0.0
    cycle_count = 0

    for row in reader:
        if not row.get("status") or not row.get("created_at") or not row.get("updated_at"):
            raise ValueError(f"CSV row {reader.line_num} is missing a required value")
        status = row["status"].strip().upper()
        created = _date(row["created_at"])
        updated = _date(row["updated_at"])
        due = _date(row["due_at"]) if row.get("due_at", "").strip() else None
        total += 1
        status_counts[status] = status_counts.get(status, 0) + 1
        if status == "DONE":
            completed += 1
            cycle_seconds += max(0.0, (updated - created).total_seconds())
            cycle_count += 1
        elif due and due < now:
            overdue += 1

    return {
        "total": total,
        "completed": completed,
        "overdue": overdue,
        "completion_rate": round(completed / total, 4) if total else 0.0,
        "average_cycle_hours": round(cycle_seconds / cycle_count / 3600, 2) if cycle_count else None,
        "status_counts": dict(sorted(status_counts.items())),
    }