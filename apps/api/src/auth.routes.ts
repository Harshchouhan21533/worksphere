import { createHmac, randomBytes } from "node:crypto";
import { Router, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "./db";
import { config } from "./config";
import { AppError } from "./errors";
import { authenticate, requireAuth, signAccessToken } from "./security";

export const authRouter = Router();
const password = z.string().min(12).max(128);
const email = z.string().email().max(254).transform((value) => value.toLowerCase());
const hash = (value: string) => createHmac("sha256", config.refreshSecret).update(value).digest("hex");
const cookieOptions = {
  httpOnly: true,
  secure: config.isProduction,
  sameSite: "lax" as const,
  path: "/api/v1/auth",
};

async function issueRefreshToken(userId: string, organizationId: string) {
  const token = randomBytes(48).toString("base64url");
  await db.refreshToken.create({
    data: {
      tokenHash: hash(token),
      userId,
      organizationId,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });
  return token;
}

function respondWithSession(
  res: Response,
  user: { id: string; email: string; name: string; isPlatformAdmin: boolean },
  organization: { id: string; name: string },
  role: "OWNER" | "MANAGER" | "MEMBER" | "AUDITOR",
  refreshToken: string,
) {
  res.cookie("refreshToken", refreshToken, { ...cookieOptions, maxAge: 30 * 24 * 60 * 60 * 1000 });
  res.json({
    accessToken: signAccessToken({
      id: user.id,
      email: user.email,
      organizationId: organization.id,
      role,
      platformAdmin: user.isPlatformAdmin,
    }),
    user: { id: user.id, email: user.email, name: user.name },
    organization: { id: organization.id, name: organization.name },
    role,
    platformAdmin: user.isPlatformAdmin,
  });
}

authRouter.post("/register", async (req, res) => {
  const input = z.object({
    name: z.string().trim().min(2).max(80),
    organization: z.string().trim().min(2).max(100),
    email,
    password,
  }).parse(req.body);

  const passwordHash = await bcrypt.hash(input.password, 12);
  const slug = `${input.organization.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${randomBytes(3).toString("hex")}`;
  const user = await db.user.create({
    data: {
      email: input.email,
      name: input.name,
      passwordHash,
      memberships: { create: { role: "OWNER", organization: { create: { name: input.organization, slug } } } },
    },
    include: { memberships: { include: { organization: true } } },
  });
  const membership = user.memberships[0];
  if (!membership) throw new AppError(500, "Could not create organization membership");
  const refresh = await issueRefreshToken(user.id, membership.organizationId);
  respondWithSession(res, user, membership.organization, membership.role, refresh);
});

authRouter.post("/login", async (req, res) => {
  const input = z.object({ email, password: z.string().min(1), organizationId: z.string().optional() }).parse(req.body);
  const user = await db.user.findUnique({
    where: { email: input.email },
    include: { memberships: { include: { organization: true } } },
  });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AppError(401, "Email or password is incorrect", "INVALID_CREDENTIALS");
  }
  const membership = input.organizationId
    ? user.memberships.find((item) => item.organizationId === input.organizationId)
    : user.memberships[0];
  if (!membership) throw new AppError(403, "User does not belong to this organization", "FORBIDDEN");
  const refresh = await issueRefreshToken(user.id, membership.organizationId);
  respondWithSession(res, user, membership.organization, membership.role, refresh);
});

authRouter.post("/refresh", async (req, res) => {
  const token = req.cookies?.refreshToken as string | undefined;
  if (!token) throw new AppError(401, "Refresh token required", "UNAUTHENTICATED");

  const refreshHash = hash(token);
  const replacement = randomBytes(48).toString("base64url");
  const session = await db.$transaction(async (tx) => {
    const stored = await tx.refreshToken.findUnique({ where: { tokenHash: refreshHash } });
    if (!stored || stored.revokedAt || stored.expiresAt <= new Date()) {
      throw new AppError(401, "Refresh token is invalid or expired", "UNAUTHENTICATED");
    }
    const revoked = await tx.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) throw new AppError(401, "Refresh token has already been used", "UNAUTHENTICATED");
    const membership = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId: stored.organizationId, userId: stored.userId } },
      include: { user: true, organization: true },
    });
    if (!membership) throw new AppError(401, "Organization membership is no longer active", "UNAUTHENTICATED");
    await tx.refreshToken.create({
      data: {
        tokenHash: hash(replacement),
        userId: stored.userId,
        organizationId: stored.organizationId,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    return membership;
  });
  res.cookie("refreshToken", replacement, { ...cookieOptions, maxAge: 30 * 24 * 60 * 60 * 1000 });
  res.json({
    accessToken: signAccessToken({
      id: session.userId,
      email: session.user.email,
      organizationId: session.organizationId,
      role: session.role,
      platformAdmin: session.user.isPlatformAdmin,
    }),
    user: { id: session.userId, email: session.user.email, name: session.user.name },
    organization: { id: session.organization.id, name: session.organization.name },
    role: session.role,
    platformAdmin: session.user.isPlatformAdmin,
  });
});

authRouter.post("/logout", async (req, res) => {
  const token = req.cookies?.refreshToken as string | undefined;
  if (token) await db.refreshToken.updateMany({ where: { tokenHash: hash(token), revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie("refreshToken", cookieOptions);
  res.status(204).end();
});

authRouter.get("/me", authenticate, async (req, res) => {
  const auth = requireAuth(req);
  const user = await db.user.findUnique({
    where: { id: auth.userId },
    select: { id: true, email: true, name: true, isPlatformAdmin: true },
  });
  if (!user) throw new AppError(401, "User no longer exists", "UNAUTHENTICATED");
  res.json({ user, organizationId: auth.organizationId, role: auth.role, platformAdmin: user.isPlatformAdmin });
});

authRouter.get("/organizations", authenticate, async (req, res) => {
  const auth = requireAuth(req);
  const memberships = await db.membership.findMany({
    where: { userId: auth.userId },
    include: { organization: { select: { id: true, name: true, slug: true } } },
    orderBy: { createdAt: "asc" },
  });
  res.json({
    items: memberships.map(({ organization, role }) => ({ ...organization, role })),
  });
});

authRouter.post("/switch-organization", authenticate, async (req, res) => {
  const auth = requireAuth(req);
  const { organizationId } = z.object({ organizationId: z.string().min(1).max(64) }).parse(req.body);
  const refreshToken = randomBytes(48).toString("base64url");
  const membership = await db.$transaction(async (tx) => {
    const member = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: auth.userId } },
      include: { user: true, organization: true },
    });
    if (!member) throw new AppError(404, "Organization not found", "NOT_FOUND");
    const currentRefresh = req.cookies?.refreshToken as string | undefined;
    if (currentRefresh) {
      await tx.refreshToken.updateMany({
        where: { tokenHash: hash(currentRefresh), userId: auth.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    await tx.refreshToken.create({
      data: {
        tokenHash: hash(refreshToken),
        userId: auth.userId,
        organizationId,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorId: auth.userId,
        action: "organization.switched",
        resourceType: "organization",
        resourceId: organizationId,
        requestId: req.requestId,
      },
    });
    return member;
  });
  respondWithSession(res, membership.user, membership.organization, membership.role, refreshToken);
});

authRouter.post("/accept-invitation", async (req, res) => {
  const input = z.object({
    token: z.string().min(20).max(256),
    email,
    name: z.string().trim().min(2).max(80).optional(),
    password,
  }).parse(req.body);
  const pendingInvite = await db.invitation.findUnique({ where: { tokenHash: hash(input.token) } });
  if (!pendingInvite || pendingInvite.acceptedAt || pendingInvite.expiresAt <= new Date() || pendingInvite.email !== input.email) {
    throw new AppError(400, "Invitation is invalid or expired", "INVALID_INVITATION");
  }
  const passwordHash = await bcrypt.hash(input.password, 12);
  const refreshToken = randomBytes(48).toString("base64url");
  const membership = await db.$transaction(async (tx) => {
    const invite = await tx.invitation.findUnique({ where: { tokenHash: hash(input.token) } });
    if (!invite || invite.acceptedAt || invite.expiresAt <= new Date() || invite.email !== input.email) {
      throw new AppError(400, "Invitation is invalid or expired", "INVALID_INVITATION");
    }
    let user = await tx.user.findUnique({ where: { email: input.email } });
    if (user) {
      if (!(await bcrypt.compare(input.password, user.passwordHash))) {
        throw new AppError(401, "Email or password is incorrect", "INVALID_CREDENTIALS");
      }
    } else {
      if (!input.name) throw new AppError(400, "Name is required for a new account", "VALIDATION_ERROR");
      user = await tx.user.create({
        data: { email: input.email, name: input.name, passwordHash },
      });
    }
    const accepted = await tx.invitation.updateMany({
      where: { id: invite.id, acceptedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date() },
    });
    if (accepted.count !== 1) throw new AppError(400, "Invitation has already been accepted", "INVALID_INVITATION");
    const created = await tx.membership.create({
      data: { organizationId: invite.organizationId, userId: user.id, role: invite.role },
      include: { organization: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId: invite.organizationId,
        actorId: user.id,
        action: "invitation.accepted",
        resourceType: "invitation",
        resourceId: invite.id,
        requestId: req.requestId,
      },
    });
    await tx.refreshToken.create({
      data: {
        tokenHash: hash(refreshToken),
        userId: user.id,
        organizationId: invite.organizationId,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    return { ...created, user };
  });
  respondWithSession(res, membership.user, membership.organization, membership.role, refreshToken);
});