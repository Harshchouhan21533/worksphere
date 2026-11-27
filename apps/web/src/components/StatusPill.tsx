const styles: Record<string, string> = {
  PLANNING: "status-planning",
  ACTIVE: "status-active",
  ON_HOLD: "status-on_hold",
  COMPLETED: "status-completed",
  TODO: "status-todo",
  IN_PROGRESS: "status-in_progress",
  BLOCKED: "status-blocked",
  DONE: "status-done",
};

export function StatusPill({ status }: { status: string }) {
  const label = status.toLowerCase().replaceAll("_", " ");
  return <span className={`status-pill ${styles[status] ?? "status-neutral"}`}>{label}</span>;
}