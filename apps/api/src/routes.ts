import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { Role, TaskStatus } from "@prisma/client";
import { z } from "zod";
import { recordAudit } from "./audit";
import { config } from "./config";
import { db } from "./db";
import { AppError } from "./errors";
import { enqueueNotification } from "./notifications";
import { createEventSubscriber, publishOrganizationEvent } from "./realtime";
import { allowRoles, authenticate, requireAuth, requirePlatformAdmin } from "./security";

export const apiRouter = Router();
const roles = {
  managers: allowRoles(Role.OWNER, Role.MANAGER),
  writers: allowRoles(Role.OWNER, Role.MANAGER, Role.MEMBER),
};
const pageInput = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const id = z.string().min(1).max(64);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

async function assertMember(organizationId: string, userId: string) {
  const member = await db.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
  });
  if (!member) throw new AppError(404, "Resource not found", "NOT_FOUND");
}

apiRouter.use(authenticate);

apiRouter.get("/events", async (req, res) => {
  const auth = requireAuth(req);
  const subscriber = createEventSubscriber();
  const channel = `organization:${auth.organizationId}`;
  const onMessage = (receivedChannel: string, message: string) => {
    if (receivedChannel === channel) res.write(`data: ${message}\n\n`);
  };
  subscriber.on("message", onMessage);
  subscriber.on("error", (error) => {
    console.error(JSON.stringify({ level: "error", requestId: req.requestId, message: "realtime_subscriber_failed", error: error.message }));
    res.end();
  });
  try {
    await subscriber.subscribe(channel);
  } catch (error) {
    await subscriber.quit();
    throw error;
  }
  res.status(200).set({
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.flushHeaders();
  const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 25_000);
  const maxDuration = setTimeout(() => res.end(), 14 * 60 * 1000);
  req.once("close", () => {
    clearInterval(heartbeat);
    clearTimeout(maxDuration);
    subscriber.removeListener("message", onMessage);
    void subscriber.unsubscribe(channel)
      .then(() => subscriber.quit())
      .catch((error: unknown) => {
        console.error(JSON.stringify({
          level: "error",
          requestId: req.requestId,
          message: "realtime_cleanup_failed",
          error: error instanceof Error ? error.name : "UnknownError",
        }));
        subscriber.disconnect();
      });
  });
});

apiRouter.get("/platform/organizations", requirePlatformAdmin, async (req, res) => {
  const { page, limit } = pageInput.parse(req.query);
  const [items, total] = await db.$transaction([
    db.organization.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        _count: { select: { memberships: true, projects: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.organization.count(),
  ]);
  res.json({ items, page, limit, total });
});

apiRouter.get("/organization", async (req, res) => {
  const auth = requireAuth(req);
  const organization = await db.organization.findUnique({
    where: { id: auth.organizationId },
    include: { memberships: { include: { user: { select: { id: true, name: true, email: true } } } } },
  });
  if (!organization) throw new AppError(404, "Organization not found", "NOT_FOUND");
  res.json({
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    members: organization.memberships.map(({ user, role }) => ({ ...user, role })),
  });
});

apiRouter.get("/projects", async (req, res) => {
  const auth = requireAuth(req);
  const { page, limit } = pageInput.parse(req.query);
  const [items, total] = await db.$transaction([
    db.project.findMany({
      where: { organizationId: auth.organizationId },
      include: { _count: { select: { tasks: true, milestones: true } } },
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.project.count({ where: { organizationId: auth.organizationId } }),
  ]);
  res.json({ items, page, limit, total });
});

apiRouter.post("/projects", roles.managers, async (req, res) => {
  const input = z.object({
    name: z.string().trim().min(2).max(120),
    description: z.string().max(2000).default(""),
    status: z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED"]).default("PLANNING"),
  }).parse(req.body);
  const auth = requireAuth(req);
  const project = await db.$transaction(async (tx) => {
    const created = await tx.project.create({
      data: { ...input, organizationId: auth.organizationId, createdById: auth.userId },
    });
    await recordAudit(tx, req, "project.created", "project", created.id);
    await tx.activityEvent.create({
      data: {
        organizationId: auth.organizationId,
        actorId: auth.userId,
        entityType: "project",
        entityId: created.id,
        action: "created",
        details: { name: created.name },
      },
    });
    return created;
  });
  await publishOrganizationEvent(auth.organizationId, { type: "project.created", projectId: project.id });
  res.status(201).json(project);
});

apiRouter.patch("/projects/:projectId", roles.managers, async (req, res) => {
  const projectId = id.parse(req.params.projectId);
  const input = z.object({
    version: z.number().int().min(1),
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().max(2000).optional(),
    status: z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED"]).optional(),
  }).refine((value) => Object.keys(value).some((key) => key !== "version"), "Provide at least one field to update").parse(req.body);
  const auth = requireAuth(req);
  const current = await db.project.findFirst({ where: { id: projectId, organizationId: auth.organizationId } });
  if (!current) throw new AppError(404, "Project not found", "NOT_FOUND");
  const { version, ...changes } = input;
  const project = await db.$transaction(async (tx) => {
    const updated = await tx.project.updateMany({
      where: { id: projectId, organizationId: auth.organizationId, version },
      data: { ...changes, version: { increment: 1 } },
    });
    if (updated.count !== 1) throw new AppError(409, "Project changed since you loaded it; refresh and retry", "VERSION_CONFLICT");
    const result = await tx.project.findUniqueOrThrow({ where: { id: projectId } });
    await recordAudit(tx, req, "project.updated", "project", projectId);
    await tx.activityEvent.create({
      data: {
        organizationId: auth.organizationId,
        actorId: auth.userId,
        entityType: "project",
        entityId: projectId,
        action: "updated",
        details: { fromVersion: version, toVersion: result.version, changed: Object.keys(changes) },
      },
    });
    return result;
  });
  await publishOrganizationEvent(auth.organizationId, { type: "project.updated", projectId, version: project.version });
  res.json(project);
});

apiRouter.get("/projects/:projectId/milestones", async (req, res) => {
  const auth = requireAuth(req);
  const projectId = id.parse(req.params.projectId);
  const project = await db.project.findFirst({ where: { id: projectId, organizationId: auth.organizationId } });
  if (!project) throw new AppError(404, "Project not found", "NOT_FOUND");
  const items = await db.milestone.findMany({
    where: { organizationId: auth.organizationId, projectId },
    orderBy: { dueAt: "asc" },
  });
  res.json({ items });
});

apiRouter.post("/projects/:projectId/milestones", roles.managers, async (req, res) => {
  const auth = requireAuth(req);
  const projectId = id.parse(req.params.projectId);
  const input = z.object({
    name: z.string().trim().min(2).max(120),
    dueAt: z.string().datetime().nullable().optional().transform((value) => value ? new Date(value) : null),
  }).parse(req.body);
  const project = await db.project.findFirst({ where: { id: projectId, organizationId: auth.organizationId } });
  if (!project) throw new AppError(404, "Project not found", "NOT_FOUND");
  const milestone = await db.$transaction(async (tx) => {
    const created = await tx.milestone.create({
      data: { ...input, organizationId: auth.organizationId, projectId },
    });
    await recordAudit(tx, req, "milestone.created", "milestone", created.id);
    return created;
  });
  await publishOrganizationEvent(auth.organizationId, { type: "milestone.created", milestoneId: milestone.id, projectId });
  res.status(201).json(milestone);
});

apiRouter.patch("/milestones/:milestoneId", roles.managers, async (req, res) => {
  const auth = requireAuth(req);
  const milestoneId = id.parse(req.params.milestoneId);
  const { completed } = z.object({ completed: z.boolean() }).parse(req.body);
  const milestone = await db.milestone.findFirst({
    where: { id: milestoneId, organizationId: auth.organizationId },
    select: { id: true },
  });
  if (!milestone) throw new AppError(404, "Milestone not found", "NOT_FOUND");
  const updated = await db.$transaction(async (tx) => {
    const result = await tx.milestone.update({
      where: { id: milestoneId },
      data: { completedAt: completed ? new Date() : null },
    });
    await recordAudit(tx, req, completed ? "milestone.completed" : "milestone.reopened", "milestone", milestoneId);
    return result;
  });
  await publishOrganizationEvent(auth.organizationId, { type: "milestone.updated", milestoneId });
  res.json(updated);
});

apiRouter.get("/tasks", async (req, res) => {
  const auth = requireAuth(req);
  const { page, limit } = pageInput.parse(req.query);
  const query = z.object({
    projectId: id.optional(),
    status: z.nativeEnum(TaskStatus).optional(),
  }).parse(req.query);
  if (query.projectId) {
    const project = await db.project.findFirst({
      where: { id: query.projectId, organizationId: auth.organizationId },
      select: { id: true },
    });
    if (!project) throw new AppError(404, "Project not found", "NOT_FOUND");
  }
  const where = {
    organizationId: auth.organizationId,
    ...(query.projectId ? { projectId: query.projectId } : {}),
    ...(query.status ? { status: query.status } : {}),
  };
  const [items, total] = await db.$transaction([
    db.task.findMany({
      where,
      include: { assignee: { select: { id: true, name: true, email: true } }, _count: { select: { comments: true, subtasks: true } } },
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.task.count({ where }),
  ]);
  res.json({ items, page, limit, total });
});

apiRouter.post("/tasks", roles.writers, async (req, res) => {
  const input = z.object({
    projectId: id,
    title: z.string().trim().min(2).max(180),
    description: z.string().max(5000).default(""),
    status: z.nativeEnum(TaskStatus).default(TaskStatus.TODO),
    priority: z.number().int().min(1).max(4).default(2),
    assigneeId: id.nullable().optional(),
    parentId: id.nullable().optional(),
    dueAt: z.string().datetime().nullable().optional().transform((value) => value ? new Date(value) : null),
  }).parse(req.body);
  const auth = requireAuth(req);
  const project = await db.project.findFirst({
    where: { id: input.projectId, organizationId: auth.organizationId },
    select: { id: true },
  });
  if (!project) throw new AppError(404, "Project not found", "NOT_FOUND");
  if (input.assigneeId) await assertMember(auth.organizationId, input.assigneeId);
  if (input.parentId) {
    const parent = await db.task.findFirst({
      where: { id: input.parentId, organizationId: auth.organizationId, projectId: input.projectId },
      select: { id: true },
    });
    if (!parent) throw new AppError(400, "Parent task must belong to this project", "INVALID_PARENT");
  }

  const task = await db.$transaction(async (tx) => {
    const created = await tx.task.create({
      data: { ...input, organizationId: auth.organizationId, projectId: input.projectId },
    });
    await recordAudit(tx, req, "task.created", "task", created.id);
    await tx.activityEvent.create({
      data: {
        organizationId: auth.organizationId,
        actorId: auth.userId,
        entityType: "task",
        entityId: created.id,
        action: "created",
        details: { title: created.title },
      },
    });
    return created;
  });
  await publishOrganizationEvent(auth.organizationId, { type: "task.created", taskId: task.id, version: task.version });
  if (task.assigneeId && task.assigneeId !== auth.userId) {
    await enqueueNotification({
      organizationId: auth.organizationId,
      userId: task.assigneeId,
      idempotencyKey: `task:${task.id}:assigned:${task.version}`,
      message: `You were assigned "${task.title}"`,
    });
  }
  res.status(201).json(task);
});

apiRouter.patch("/tasks/:taskId", roles.writers, async (req, res) => {
  const taskId = id.parse(req.params.taskId);
  const input = z.object({
    version: z.number().int().min(1),
    title: z.string().trim().min(2).max(180).optional(),
    description: z.string().max(5000).optional(),
    status: z.nativeEnum(TaskStatus).optional(),
    priority: z.number().int().min(1).max(4).optional(),
    assigneeId: id.nullable().optional(),
    dueAt: z.string().datetime().nullable().optional().transform((value) => value === undefined ? undefined : value === null ? null : new Date(value)),
  }).refine((value) => Object.keys(value).some((key) => key !== "version"), "Provide at least one field to update").parse(req.body);
  const auth = requireAuth(req);
  if (input.assigneeId) await assertMember(auth.organizationId, input.assigneeId);
  const current = await db.task.findFirst({
    where: { id: taskId, organizationId: auth.organizationId },
  });
  if (!current) throw new AppError(404, "Task not found", "NOT_FOUND");
  const { version, ...changes } = input;

  const task = await db.$transaction(async (tx) => {
    const result = await tx.task.updateMany({
      where: { id: taskId, organizationId: auth.organizationId, version },
      data: { ...changes, version: { increment: 1 } },
    });
    if (result.count !== 1) throw new AppError(409, "Task changed since you loaded it; refresh and retry", "VERSION_CONFLICT");
    const updated = await tx.task.findUniqueOrThrow({ where: { id: taskId } });
    await recordAudit(tx, req, "task.updated", "task", taskId);
    await tx.activityEvent.create({
      data: {
        organizationId: auth.organizationId,
        actorId: auth.userId,
        entityType: "task",
        entityId: taskId,
        action: "updated",
        details: { fromVersion: version, toVersion: updated.version, changed: Object.keys(changes) },
      },
    });
    return updated;
  });
  await publishOrganizationEvent(auth.organizationId, { type: "task.updated", taskId: task.id, version: task.version });

  if (task.assigneeId && task.assigneeId !== auth.userId) {
    const rules = input.status && input.status !== current.status
      ? await db.workflowRule.findMany({
          where: { organizationId: auth.organizationId, enabled: true, triggerStatus: input.status },
        })
      : [];
    for (const rule of rules) {
      await enqueueNotification({
        organizationId: auth.organizationId,
        userId: task.assigneeId,
        idempotencyKey: `workflow:${rule.id}:task:${task.id}:version:${task.version}`,
        message: `${rule.name}: "${task.title}" is now ${task.status.toLowerCase().replace("_", " ")}`,
      });
    }
    if (task.assigneeId !== current.assigneeId) {
      await enqueueNotification({
        organizationId: auth.organizationId,
        userId: task.assigneeId,
        idempotencyKey: `task:${task.id}:assigned:${task.version}`,
        message: `You were assigned "${task.title}"`,
      });
    }
  }
  res.json(task);
});

apiRouter.get("/tasks/:taskId/comments", async (req, res) => {
  const auth = requireAuth(req);
  const taskId = id.parse(req.params.taskId);
  const task = await db.task.findFirst({ where: { id: taskId, organizationId: auth.organizationId }, select: { id: true } });
  if (!task) throw new AppError(404, "Task not found", "NOT_FOUND");
  const items = await db.comment.findMany({
    where: { organizationId: auth.organizationId, taskId },
    include: { author: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
  res.json({ items });
});

apiRouter.post("/tasks/:taskId/comments", roles.writers, async (req, res) => {
  const auth = requireAuth(req);
  const taskId = id.parse(req.params.taskId);
  const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body);
  const task = await db.task.findFirst({ where: { id: taskId, organizationId: auth.organizationId }, select: { id: true } });
  if (!task) throw new AppError(404, "Task not found", "NOT_FOUND");
  const comment = await db.$transaction(async (tx) => {
    const created = await tx.comment.create({
      data: { organizationId: auth.organizationId, taskId, authorId: auth.userId, body },
      include: { author: { select: { id: true, name: true } } },
    });
    await recordAudit(tx, req, "comment.created", "comment", created.id);
    await tx.activityEvent.create({
      data: {
        organizationId: auth.organizationId,
        actorId: auth.userId,
        entityType: "task",
        entityId: taskId,
        action: "commented on",
        details: { commentId: created.id },
      },
    });
    return created;
  });
  await publishOrganizationEvent(auth.organizationId, { type: "comment.created", taskId, commentId: comment.id });
  res.status(201).json(comment);
});

apiRouter.post("/tasks/:taskId/attachments", roles.writers, async (req, res) => {
  const auth = requireAuth(req);
  const taskId = id.parse(req.params.taskId);
  const input = z.object({
    fileName: z.string().trim().min(1).max(255),
    storageKey: z.string().trim().min(1).max(512),
    contentType: z.string().trim().min(1).max(128),
    sizeBytes: z.number().int().positive().max(25_000_000),
  }).parse(req.body);
  const task = await db.task.findFirst({ where: { id: taskId, organizationId: auth.organizationId }, select: { id: true } });
  if (!task) throw new AppError(404, "Task not found", "NOT_FOUND");
  const attachment = await db.$transaction(async (tx) => {
    const created = await tx.attachment.create({
      data: { ...input, organizationId: auth.organizationId, taskId, uploadedById: auth.userId },
    });
    await recordAudit(tx, req, "attachment.registered", "attachment", created.id);
    return created;
  });
  res.status(201).json(attachment);
});

apiRouter.get("/tasks/:taskId/attachments", async (req, res) => {
  const auth = requireAuth(req);
  const taskId = id.parse(req.params.taskId);
  const task = await db.task.findFirst({
    where: { id: taskId, organizationId: auth.organizationId },
    select: { id: true },
  });
  if (!task) throw new AppError(404, "Task not found", "NOT_FOUND");
  const items = await db.attachment.findMany({
    where: { organizationId: auth.organizationId, taskId },
    select: { id: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ items });
});

apiRouter.get("/invitations", async (req, res) => {
  const auth = requireAuth(req);
  const items = await db.invitation.findMany({
    where: { organizationId: auth.organizationId, acceptedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, role: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ items });
});

apiRouter.post("/invitations", roles.managers, async (req, res) => {
  const auth = requireAuth(req);
  const input = z.object({
    email: z.string().email().max(254).transform((value) => value.toLowerCase()),
    role: z.enum(["MANAGER", "MEMBER", "AUDITOR"]).default("MEMBER"),
  }).parse(req.body);
  const token = randomBytes(32).toString("base64url");
  const invitation = await db.$transaction(async (tx) => {
    const created = await tx.invitation.create({
      data: {
        organizationId: auth.organizationId,
        email: input.email,
        role: input.role,
        tokenHash: hash(token),
        expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
      },
      select: { id: true, email: true, role: true, expiresAt: true },
    });
    await recordAudit(tx, req, "invitation.created", "invitation", created.id);
    return created;
  });
  res.status(201).json({ ...invitation, token });
});

apiRouter.get("/workflow-rules", async (req, res) => {
  const auth = requireAuth(req);
  const items = await db.workflowRule.findMany({
    where: { organizationId: auth.organizationId },
    orderBy: { createdAt: "desc" },
  });
  res.json({ items });
});

apiRouter.post("/workflow-rules", roles.managers, async (req, res) => {
  const auth = requireAuth(req);
  const input = z.object({
    name: z.string().trim().min(2).max(120),
    triggerStatus: z.nativeEnum(TaskStatus),
    enabled: z.boolean().default(true),
  }).parse(req.body);
  const rule = await db.$transaction(async (tx) => {
    const created = await tx.workflowRule.create({
      data: { ...input, organizationId: auth.organizationId },
    });
    await recordAudit(tx, req, "workflow.created", "workflow", created.id);
    return created;
  });
  res.status(201).json(rule);
});

apiRouter.patch("/workflow-rules/:ruleId", roles.managers, async (req, res) => {
  const auth = requireAuth(req);
  const ruleId = id.parse(req.params.ruleId);
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  const rule = await db.$transaction(async (tx) => {
    const updated = await tx.workflowRule.updateMany({
      where: { id: ruleId, organizationId: auth.organizationId },
      data: { enabled },
    });
    if (!updated.count) throw new AppError(404, "Workflow rule not found", "NOT_FOUND");
    const result = await tx.workflowRule.findUniqueOrThrow({ where: { id: ruleId } });
    await recordAudit(tx, req, "workflow.updated", "workflow", ruleId);
    return result;
  });
  res.json(rule);
});

apiRouter.get("/notifications", async (req, res) => {
  const auth = requireAuth(req);
  const items = await db.notification.findMany({
    where: { organizationId: auth.organizationId, userId: auth.userId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  res.json({ items });
});

apiRouter.patch("/notifications/:notificationId/read", async (req, res) => {
  const auth = requireAuth(req);
  const notificationId = id.parse(req.params.notificationId);
  const result = await db.notification.updateMany({
    where: { id: notificationId, organizationId: auth.organizationId, userId: auth.userId },
    data: { readAt: new Date() },
  });
  if (!result.count) throw new AppError(404, "Notification not found", "NOT_FOUND");
  res.status(204).end();
});

apiRouter.get("/activity", async (req, res) => {
  const auth = requireAuth(req);
  const { page, limit } = pageInput.parse(req.query);
  const [items, total] = await db.$transaction([
    db.activityEvent.findMany({
      where: { organizationId: auth.organizationId },
      include: { actor: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.activityEvent.count({ where: { organizationId: auth.organizationId } }),
  ]);
  res.json({ items, page, limit, total });
});

apiRouter.get("/audit-logs", allowRoles(Role.OWNER, Role.AUDITOR), async (req, res) => {
  const auth = requireAuth(req);
  const { page, limit } = pageInput.parse(req.query);
  const [items, total] = await db.$transaction([
    db.auditLog.findMany({
      where: { organizationId: auth.organizationId },
      include: { actor: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.auditLog.count({ where: { organizationId: auth.organizationId } }),
  ]);
  res.json({ items, page, limit, total });
});

apiRouter.get("/analytics/summary", async (req, res) => {
  const auth = requireAuth(req);
  const now = new Date();
  const [projects, tasks, overdue] = await Promise.all([
    db.project.count({ where: { organizationId: auth.organizationId } }),
    db.task.groupBy({ by: ["status"], where: { organizationId: auth.organizationId }, _count: { _all: true } }),
    db.task.count({
      where: { organizationId: auth.organizationId, dueAt: { lt: now }, status: { not: TaskStatus.DONE } },
    }),
  ]);
  res.json({
    projects,
    tasks: Object.fromEntries(tasks.map((item) => [item.status, item._count._all])),
    overdue,
  });
});

apiRouter.get("/analytics/project-health", async (req, res) => {
  const auth = requireAuth(req);
  const { projectId } = z.object({ projectId: id }).parse(req.query);
  const project = await db.project.findFirst({
    where: { id: projectId, organizationId: auth.organizationId },
    include: { tasks: { select: { status: true, createdAt: true, updatedAt: true, dueAt: true } } },
  });
  if (!project) throw new AppError(404, "Project not found", "NOT_FOUND");
  const response = await fetch(`${config.ANALYTICS_URL}/v1/project-health`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-service-key": config.analyticsApiKey },
    body: JSON.stringify({ tasks: project.tasks }),
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new AppError(503, "Analytics service is unavailable", "ANALYTICS_UNAVAILABLE");
  res.json(await response.json());
});