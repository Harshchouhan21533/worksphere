"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { acceptInvitation, api, login, logout, register, type Session, watchEvents } from "@/lib/api";
import { StatusPill } from "./StatusPill";

type Project = { id: string; name: string; description: string; status: string; _count: { tasks: number; milestones: number } };
type Task = {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE";
  priority: number;
  version: number;
  dueAt: string | null;
  assignee: { id: string; name: string } | null;
};
type DashboardData = {
  projects: { items: Project[] };
  tasks: { items: Task[] };
  summary: { projects: number; tasks: Record<string, number>; overdue: number };
  activity: { items: { id: string; action: string; entityType: string; createdAt: string; actor: { name: string } }[] };
  organization: { name: string; members: { id: string; name: string; email: string; role: string }[] };
  notifications: { items: { id: string; message: string; readAt: string | null; createdAt: string }[] };
  workflows: { items: { id: string; name: string; triggerStatus: Task["status"]; enabled: boolean }[] };
};
type Section = "Overview" | "Projects" | "Tasks" | "Workflows" | "Activity" | "Team" | "Audit" | "Platform";

const navigation: Section[] = ["Overview", "Projects", "Tasks", "Workflows", "Activity", "Team"];
const statuses: Task["status"][] = ["TODO", "IN_PROGRESS", "BLOCKED", "DONE"];

function message(error: Error | null) {
  return error?.message ?? "Something went wrong. Please try again.";
}

export function Dashboard() {
  const client = useQueryClient();
  const [section, setSection] = useState<Section>("Overview");
  const [authMode, setAuthMode] = useState<"login" | "register" | "invite">("login");
  const [authError, setAuthError] = useState("");
  const [live, setLive] = useState(false);
  const [form, setForm] = useState({ name: "", organization: "", email: "", password: "" });
  const [projectName, setProjectName] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskProjectId, setTaskProjectId] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [ruleName, setRuleName] = useState("");
  const [ruleStatus, setRuleStatus] = useState<Task["status"]>("DONE");
  const [milestoneName, setMilestoneName] = useState("");
  const [milestoneProjectId, setMilestoneProjectId] = useState("");
  const [milestoneDueAt, setMilestoneDueAt] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const sessionQuery = useQuery({
    queryKey: ["session"],
    queryFn: () => api<Session>("/auth/refresh", { method: "POST" }, false),
    retry: false,
    staleTime: Infinity,
  });
  const commentMutation = useMutation({
    mutationFn: () => api(`/tasks/${selectedTaskId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: commentDraft }),
    }),
    onSuccess: async () => {
      setCommentDraft("");
      await client.invalidateQueries({ queryKey: ["comments", selectedTaskId] });
    },
  });
  const session = sessionQuery.data;
  const organizationsQuery = useQuery({
    queryKey: ["organizations", session?.user.id],
    enabled: Boolean(session),
    queryFn: () => api<{ items: { id: string; name: string; role: Session["role"] }[] }>("/auth/organizations"),
  });
  const switchOrganizationMutation = useMutation({
    mutationFn: (organizationId: string) => api<Session>("/auth/switch-organization", {
      method: "POST",
      body: JSON.stringify({ organizationId }),
    }),
    onSuccess: async (value) => {
      client.setQueryData(["session"], value);
      await client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const dashboardQuery = useQuery({
    queryKey: ["dashboard", session?.organization.id],
    enabled: Boolean(session),
    queryFn: async () => {
      const [projects, tasks, summary, activity, organization, notifications, workflows] = await Promise.all([
        api<DashboardData["projects"]>("/projects?limit=100"),
        api<DashboardData["tasks"]>("/tasks?limit=100"),
        api<DashboardData["summary"]>("/analytics/summary"),
        api<DashboardData["activity"]>("/activity?limit=8"),
        api<DashboardData["organization"]>("/organization"),
        api<DashboardData["notifications"]>("/notifications"),
        api<DashboardData["workflows"]>("/workflow-rules"),
      ]);
      return { projects, tasks, summary, activity, organization, notifications, workflows };
    },
  });
  const workflowMutation = useMutation({
    mutationFn: () => api("/workflow-rules", {
      method: "POST",
      body: JSON.stringify({ name: ruleName, triggerStatus: ruleStatus }),
    }),
    onSuccess: async () => {
      setRuleName("");
      await client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const milestoneMutation = useMutation({
    mutationFn: () => api(`/projects/${milestoneProjectId}/milestones`, {
      method: "POST",
      body: JSON.stringify({
        name: milestoneName,
        dueAt: milestoneDueAt ? `${milestoneDueAt}T00:00:00.000Z` : null,
      }),
    }),
    onSuccess: async () => {
      setMilestoneName("");
      setMilestoneDueAt("");
      await client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const platformQuery = useQuery({
    queryKey: ["platform-organizations"],
    enabled: Boolean(session?.platformAdmin),
    queryFn: () => api<{ items: { id: string; name: string; slug: string; _count: { memberships: number; projects: number } }[] }>("/platform/organizations?limit=100"),
  });
  const auditQuery = useQuery({
    queryKey: ["audit-logs", session?.organization.id],
    enabled: session?.role === "OWNER" || session?.role === "AUDITOR",
    queryFn: () => api<{ items: { id: string; action: string; resourceType: string; createdAt: string; actor: { name: string } }[] }>("/audit-logs?limit=50"),
  });
  const commentsQuery = useQuery({
    queryKey: ["comments", selectedTaskId],
    enabled: Boolean(selectedTaskId),
    queryFn: () => api<{ items: { id: string; body: string; createdAt: string; author: { name: string } }[] }>(`/tasks/${selectedTaskId}/comments`),
  });

  const authMutation = useMutation({
    mutationFn: () => authMode === "login"
      ? login({ email: form.email, password: form.password })
      : authMode === "register"
        ? register(form)
        : acceptInvitation({ token: inviteToken, email: form.email, name: form.name || undefined, password: form.password }),
    onSuccess: (value) => {
      client.setQueryData(["session"], value);
      setAuthError("");
      setInviteToken("");
    },
    onError: (error: Error) => setAuthError(error.message),
  });
  const projectMutation = useMutation({
    mutationFn: () => api<Project>("/projects", {
      method: "POST",
      body: JSON.stringify({ name: projectName }),
    }),
    onSuccess: async (created) => {
      setProjectName("");
      setTaskProjectId(created.id);
      await client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const taskMutation = useMutation({
    mutationFn: () => api<Task>("/tasks", {
      method: "POST",
      body: JSON.stringify({ projectId: taskProjectId, title: taskTitle }),
    }),
    onSuccess: async () => {
      setTaskTitle("");
      await client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const statusMutation = useMutation({
    mutationFn: ({ task, status }: { task: Task; status: Task["status"] }) => api<Task>(`/tasks/${task.id}`, {
      method: "PATCH",
      body: JSON.stringify({ version: task.version, status }),
    }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["dashboard"] }),
  });
  const inviteMutation = useMutation({
    mutationFn: () => api<{ token: string }>("/invitations", {
      method: "POST",
      body: JSON.stringify({ email: inviteEmail, role: "MEMBER" }),
    }),
    onSuccess: async (result) => {
      setInviteToken(result.token);
      setInviteEmail("");
      await client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const notificationMutation = useMutation({
    mutationFn: (notificationId: string) => api<void>(`/notifications/${notificationId}/read`, { method: "PATCH" }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["dashboard"] }),
  });

  useEffect(() => {
    if (!session) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const connect = async () => {
      try {
        await watchEvents(
          () => void client.invalidateQueries({ queryKey: ["dashboard"] }),
          controller.signal,
          () => setLive(true),
        );
      } catch {
        if (!stopped) setLive(false);
      }
      if (!stopped) retry = setTimeout(connect, 2000);
    };
    void connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      controller.abort();
      setLive(false);
    };
  }, [session, client]);

  if (sessionQuery.isLoading) return <main className="loading-screen">Loading your workspace…</main>;
  if (!session) {
    const submit = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      authMutation.mutate();
    };
    return (
      <main className="auth-page">
        <section className="auth-card">
          <Link className="brand auth-brand" href="/">◈ <span>worksphere</span></Link>
          <p className="eyebrow">YOUR TEAM, IN SYNC</p>
          <h1>{authMode === "login" ? "Welcome back" : authMode === "register" ? "Create your workspace" : "Join your team"}</h1>
          <p className="muted">{authMode === "login" ? "Sign in to pick up where your team left off." : authMode === "register" ? "A calm, clear space to get meaningful work done." : "Enter the invitation details shared by your organization."}</p>
          <form className="stack-form" onSubmit={submit}>
            {authMode === "register" && <>
              <label>Your name<input required minLength={2} maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Organization<input required minLength={2} maxLength={100} value={form.organization} onChange={(e) => setForm({ ...form, organization: e.target.value })} /></label>
            </>}
            {authMode === "invite" && <>
              <label>Your name <span className="muted">(for a new account)</span><input minLength={2} maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Invitation token<input required minLength={20} maxLength={256} value={inviteToken} onChange={(e) => setInviteToken(e.target.value)} /></label>
            </>}
            <label>Email address<input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label>Password<input required type="password" minLength={12} autoComplete={authMode === "login" ? "current-password" : "new-password"} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
            {authError && <p className="form-error" role="alert">{authError}</p>}
            <button className="button primary wide" disabled={authMutation.isPending}>{authMutation.isPending ? "Please wait…" : authMode === "login" ? "Sign in" : authMode === "register" ? "Create workspace" : "Accept invitation"}</button>
          </form>
          <p className="auth-switch">
            {authMode === "register" ? "Already have an account?" : authMode === "login" ? "New to WorkSphere?" : "Back to your account?"}{" "}
            <button type="button" onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setAuthError(""); }}>
              {authMode === "login" ? "Create an account" : "Sign in"}
            </button>
          </p>
          {authMode !== "invite" && <button className="invite-mode-button" type="button" onClick={() => { setAuthMode("invite"); setAuthError(""); }}>Have an invitation token? Join an organization</button>}
        </section>
      </main>
    );
  }

  const data = dashboardQuery.data;
  const canManage = session.role === "OWNER" || session.role === "MANAGER";
  const visibleNavigation: Section[] = [
    ...navigation,
    ...(session.role === "OWNER" || session.role === "AUDITOR" ? ["Audit" as const] : []),
    ...(session.platformAdmin ? ["Platform" as const] : []),
  ];
  const onLogout = async () => {
    await logout();
    client.removeQueries({ queryKey: ["dashboard"] });
    client.setQueryData(["session"], null);
  };
  const createProject = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    projectMutation.mutate();
  };
  const createTask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    taskMutation.mutate();
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/">◈ <span>worksphere</span></Link>
        <div className="workspace-switch"><span className="workspace-mark">{session.organization.name.slice(0, 1).toUpperCase()}</span>{(organizationsQuery.data?.items.length ?? 0) > 1 ? <label className="workspace-select-label"><span className="sr-only">Switch organization</span><select aria-label="Switch organization" value={session.organization.id} disabled={switchOrganizationMutation.isPending} onChange={(event) => switchOrganizationMutation.mutate(event.target.value)}>{organizationsQuery.data?.items.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}</select><small>{session.role.toLowerCase()}</small></label> : <span><b>{session.organization.name}</b><small>Workspace</small></span>}<span className="chevron">⌄</span></div>
        <p className="nav-label">WORKSPACE</p>
        <nav aria-label="Workspace navigation">
          {visibleNavigation.map((item, index) => <button key={item} className={`nav-item ${section === item ? "selected" : ""}`} onClick={() => setSection(item)}><span className="nav-icon">{["⌂", "▦", "☷", "✳", "◷", "♙", "▤", "⚙"][index]}</span>{item === "Platform" ? "Platform admin" : item === "Audit" ? "Audit log" : item}{item === "Team" && <span className="nav-count">{data?.organization.members.length ?? 0}</span>}</button>)}
        </nav>
        <div className="sidebar-bottom"><span className="avatar">{session.user.name.slice(0, 1).toUpperCase()}</span><span className="profile-name"><b>{session.user.name}</b><small>{session.role.toLowerCase()}</small></span><button className="icon-button" aria-label="Sign out" onClick={onLogout}>↗</button></div>
      </aside>
      <main className="main-area">
        <header className="topbar"><div><p className="eyebrow">{session.platformAdmin ? "PLATFORM ADMINISTRATION" : session.organization.name}</p><h1>{section === "Platform" ? "Organizations" : section}</h1></div><div className="topbar-actions"><span className={`live-status ${live ? "is-live" : ""}`}>{live ? "Live" : "Offline"}</span><span className="role-chip">{session.platformAdmin ? "platform admin" : session.role.toLowerCase()}</span><button className="icon-button notification-button" aria-label={`${data?.notifications.items.filter((item) => !item.readAt).length ?? 0} unread notifications`}>♧</button><span className="avatar">{session.user.name.slice(0, 1).toUpperCase()}</span></div></header>
        {switchOrganizationMutation.isError && <div className="alert" role="alert">{message(switchOrganizationMutation.error)}</div>}
        {dashboardQuery.isError && <div className="alert" role="alert">{message(dashboardQuery.error)}</div>}
        {dashboardQuery.isLoading && <div className="loading-card">Loading workspace data…</div>}
        {data && <>
          {section === "Overview" && <section className="content-grid">
            <div className="welcome-card"><div><p className="eyebrow">MONDAY, LET’S MAKE PROGRESS</p><h2>Good work starts with a clear plan.</h2><p>Here’s what’s moving across {session.organization.name}.</p></div><div className="welcome-art" aria-hidden="true">✳</div></div>
            <div className="metric-grid">
              <Metric label="Active projects" value={data.summary.projects} icon="▦" />
              <Metric label="Open tasks" value={(data.summary.tasks.TODO ?? 0) + (data.summary.tasks.IN_PROGRESS ?? 0)} icon="☷" />
              <Metric label="Completed" value={data.summary.tasks.DONE ?? 0} icon="✓" />
              <Metric label="Past due" value={data.summary.overdue} icon="◷" alert={data.summary.overdue > 0} />
            </div>
            <div className="panel project-panel"><PanelHeading title="Projects" action={() => setSection("Projects")} /><ProjectList projects={data.projects.items.slice(0, 4)} /></div>
            <div className="panel task-panel"><PanelHeading title="Recent tasks" action={() => setSection("Tasks")} /><TaskList tasks={data.tasks.items.slice(0, 5)} canEdit={session.role !== "AUDITOR"} onStatus={(task, status) => statusMutation.mutate({ task, status })} onOpen={setSelectedTaskId} /></div>
          </section>}
          {section === "Projects" && <section className="panel page-panel"><PanelHeading title="Projects" subtitle={`${data.projects.items.length} projects in this workspace`} />
            {canManage && <form className="inline-form" onSubmit={createProject}><label className="sr-only" htmlFor="project-name">New project name</label><input id="project-name" required minLength={2} maxLength={120} placeholder="Name a new project…" value={projectName} onChange={(e) => setProjectName(e.target.value)} /><button className="button primary" disabled={projectMutation.isPending}>Create project</button></form>}
            {projectMutation.isError && <p className="form-error" role="alert">{message(projectMutation.error)}</p>}
            {canManage && data.projects.items.length > 0 && <form className="inline-form" onSubmit={(event) => { event.preventDefault(); milestoneMutation.mutate(); }}><label className="sr-only" htmlFor="milestone-name">Milestone name</label><input id="milestone-name" required minLength={2} maxLength={120} placeholder="Add a project milestone…" value={milestoneName} onChange={(e) => setMilestoneName(e.target.value)} /><label className="sr-only" htmlFor="milestone-project">Project</label><select id="milestone-project" required value={milestoneProjectId} onChange={(e) => setMilestoneProjectId(e.target.value)}><option value="">Choose project</option>{data.projects.items.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select><label className="sr-only" htmlFor="milestone-due">Due date</label><input id="milestone-due" type="date" value={milestoneDueAt} onChange={(e) => setMilestoneDueAt(e.target.value)} /><button className="button primary" disabled={milestoneMutation.isPending}>Add milestone</button></form>}
            {milestoneMutation.isError && <p className="form-error" role="alert">{message(milestoneMutation.error)}</p>}<ProjectList projects={data.projects.items} /></section>}
          {section === "Tasks" && <section className="panel page-panel"><PanelHeading title="Tasks" subtitle={`${data.tasks.items.length} tasks across your projects`} />
            {session.role !== "AUDITOR" && <form className="inline-form task-create" onSubmit={createTask}><label className="sr-only" htmlFor="task-title">Task title</label><input id="task-title" required minLength={2} maxLength={180} placeholder="What needs to be done?" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} /><label className="sr-only" htmlFor="task-project">Project</label><select id="task-project" required value={taskProjectId} onChange={(e) => setTaskProjectId(e.target.value)}><option value="">Choose project</option>{data.projects.items.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select><button className="button primary" disabled={taskMutation.isPending || !data.projects.items.length}>Add task</button></form>}
            {taskMutation.isError && <p className="form-error" role="alert">{message(taskMutation.error)}</p>}{statusMutation.isError && <p className="form-error" role="alert">{message(statusMutation.error)}</p>}<TaskList tasks={data.tasks.items} canEdit={session.role !== "AUDITOR"} onStatus={(task, status) => statusMutation.mutate({ task, status })} onOpen={setSelectedTaskId} /></section>}
          {section === "Workflows" && <section className="panel page-panel"><PanelHeading title="Workflow rules" subtitle="Notify task owners when a task reaches a chosen status." />
            {canManage && <form className="inline-form" onSubmit={(event) => { event.preventDefault(); workflowMutation.mutate(); }}><label className="sr-only" htmlFor="rule-name">Rule name</label><input id="rule-name" required minLength={2} maxLength={120} placeholder="Rule name" value={ruleName} onChange={(e) => setRuleName(e.target.value)} /><label className="sr-only" htmlFor="rule-status">Trigger status</label><select id="rule-status" value={ruleStatus} onChange={(e) => { const status = statuses.find((value) => value === e.target.value); if (status) setRuleStatus(status); }}>{statuses.map((status) => <option key={status} value={status}>{status.toLowerCase().replace("_", " ")}</option>)}</select><button className="button primary" disabled={workflowMutation.isPending}>Create rule</button></form>}
            {workflowMutation.isError && <p className="form-error" role="alert">{message(workflowMutation.error)}</p>}{data.workflows.items.length ? <div className="project-list">{data.workflows.items.map((rule) => <article className="project-row" key={rule.id}><span className="project-mark">✳</span><span className="project-copy"><b>{rule.name}</b><small>Task status changes to {rule.triggerStatus.toLowerCase().replace("_", " ")}</small></span><StatusPill status={rule.enabled ? "ACTIVE" : "ON_HOLD"} /></article>)}</div> : <Empty text="No workflow rules yet." />}</section>}
          {section === "Activity" && <section className="panel page-panel"><PanelHeading title="Activity timeline" subtitle="A record of recent work in this organization" /><div className="activity-list">{data.activity.items.map((item) => <div className="activity-item" key={item.id}><span className="timeline-dot" /><div><b>{item.actor.name}</b> {item.action} a {item.entityType}<small>{new Date(item.createdAt).toLocaleString()}</small></div></div>)}{!data.activity.items.length && <Empty text="Activity will appear here as your team works." />}</div></section>}
          {section === "Audit" && <section className="panel page-panel"><PanelHeading title="Audit log" subtitle="Security-relevant changes in this organization" />{auditQuery.isLoading && <p className="muted">Loading audit history…</p>}{auditQuery.isError && <p className="form-error" role="alert">{message(auditQuery.error)}</p>}<div className="activity-list">{auditQuery.data?.items.map((item) => <div className="activity-item" key={item.id}><span className="timeline-dot" /><div><b>{item.actor.name}</b> {item.action} · {item.resourceType}<small>{new Date(item.createdAt).toLocaleString()}</small></div></div>)}</div></section>}
          {section === "Team" && <section className="panel page-panel"><PanelHeading title="Your team" subtitle={`${data.organization.members.length} members`} />
            {canManage && <form className="inline-form" onSubmit={(event) => { event.preventDefault(); inviteMutation.mutate(); }}><label className="sr-only" htmlFor="invite-email">Invite by email</label><input id="invite-email" required type="email" placeholder="colleague@company.com" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} /><button className="button primary" disabled={inviteMutation.isPending}>Invite member</button></form>}
            {inviteMutation.isError && <p className="form-error" role="alert">{message(inviteMutation.error)}</p>}{inviteToken && <p className="invite-result">Invitation created. Share this one-time token securely: <code>{inviteToken}</code></p>}
            <div className="member-list">{data.organization.members.map((member) => <div className="member-row" key={member.id}><span className="avatar">{member.name.slice(0, 1).toUpperCase()}</span><span><b>{member.name}</b><small>{member.email}</small></span><span className="role-chip">{member.role.toLowerCase()}</span></div>)}</div></section>}
          {section === "Platform" && session.platformAdmin && <section className="panel page-panel"><PanelHeading title="Organizations" subtitle="Platform-wide tenant overview" />{platformQuery.isLoading && <p className="muted">Loading organizations…</p>}{platformQuery.isError && <p className="form-error" role="alert">{message(platformQuery.error)}</p>}<div className="project-list">{platformQuery.data?.items.map((organization) => <article className="project-row" key={organization.id}><span className="project-mark">{organization.name.slice(0, 1).toUpperCase()}</span><span className="project-copy"><b>{organization.name}</b><small>{organization.slug}</small></span><span className="project-count">{organization._count.memberships} members · {organization._count.projects} projects</span></article>)}</div></section>}
          {data.notifications.items.some((item) => !item.readAt) && <div className="notification-strip"><b>Notifications</b>{data.notifications.items.filter((item) => !item.readAt).slice(0, 2).map((item) => <button className="notification-item" key={item.id} onClick={() => notificationMutation.mutate(item.id)}>{item.message} <span aria-label="Mark as read">×</span></button>)}</div>}
        </>}
        {selectedTaskId && <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedTaskId(null); }}><section className="comment-dialog" role="dialog" aria-modal="true" aria-labelledby="discussion-title"><div className="panel-heading"><h2 id="discussion-title">Task discussion</h2><button className="icon-button" aria-label="Close discussion" onClick={() => setSelectedTaskId(null)}>×</button></div>{commentsQuery.isError && <p className="form-error" role="alert">{message(commentsQuery.error)}</p>}<div className="comment-list">{commentsQuery.data?.items.map((comment) => <article className="comment-item" key={comment.id}><b>{comment.author.name}</b><small>{new Date(comment.createdAt).toLocaleString()}</small><p>{comment.body}</p></article>)}{!commentsQuery.isLoading && !commentsQuery.data?.items.length && <Empty text="Start the conversation on this task." />}</div>{session.role !== "AUDITOR" && <form className="comment-form" onSubmit={(event) => { event.preventDefault(); commentMutation.mutate(); }}><label className="sr-only" htmlFor="comment-draft">Write a comment</label><textarea id="comment-draft" required maxLength={4000} placeholder="Write a comment…" value={commentDraft} onChange={(event) => setCommentDraft(event.target.value)} /><button className="button primary" disabled={commentMutation.isPending}>Send comment</button></form>}</section></div>}
      </main>
    </div>
  );
}

function Metric({ label, value, icon, alert = false }: { label: string; value: number; icon: string; alert?: boolean }) {
  return <article className={`metric-card ${alert ? "metric-alert" : ""}`}><span className="metric-icon">{icon}</span><span className="metric-value">{value}</span><span className="metric-label">{label}</span></article>;
}

function PanelHeading({ title, subtitle, action }: { title: string; subtitle?: string; action?: () => void }) {
  return <div className="panel-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action && <button className="text-button" onClick={action}>See all <span aria-hidden="true">→</span></button>}</div>;
}

function ProjectList({ projects }: { projects: Project[] }) {
  if (!projects.length) return <Empty text="No projects yet. Create one to get started." />;
  return <div className="project-list">{projects.map((project, index) => <article className="project-row" key={project.id}><span className={`project-mark mark-${index % 4}`}>{project.name.slice(0, 1).toUpperCase()}</span><span className="project-copy"><b>{project.name}</b><small>{project.description || "No description yet"}</small></span><StatusPill status={project.status} /><span className="project-count">{project._count.tasks} tasks</span></article>)}</div>;
}

function TaskList({ tasks, canEdit, onStatus, onOpen }: { tasks: Task[]; canEdit: boolean; onStatus: (task: Task, status: Task["status"]) => void; onOpen: (taskId: string) => void }) {
  if (!tasks.length) return <Empty text="No tasks yet. Add the first task to this project." />;
  return <div className="task-list">{tasks.map((task) => <article className="task-row" key={task.id}><span className={`task-check ${task.status === "DONE" ? "checked" : ""}`}>{task.status === "DONE" ? "✓" : ""}</span><span className="task-copy"><b>{task.title}</b><small>{task.assignee?.name ?? "Unassigned"}{task.dueAt ? ` · Due ${new Date(task.dueAt).toLocaleDateString()}` : ""}</small></span>{canEdit ? <label className="sr-only" htmlFor={`status-${task.id}`}>Status for {task.title}</label> : null}{canEdit ? <select id={`status-${task.id}`} className={`task-status status-${task.status.toLowerCase()}`} value={task.status} onChange={(event) => { const status = statuses.find((value) => value === event.target.value); if (status) onStatus(task, status); }}>{statuses.map((status) => <option key={status} value={status}>{status.toLowerCase().replace("_", " ")}</option>)}</select> : <StatusPill status={task.status} />}<button className="icon-button discussion-button" aria-label={`Open discussion for ${task.title}`} onClick={() => onOpen(task.id)}>···</button></article>)}</div>;
}

function Empty({ text }: { text: string }) {
  return <div className="empty-state"><span aria-hidden="true">✳</span><p>{text}</p></div>;
}
