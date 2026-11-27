import type { Prisma } from "@prisma/client";
import type { Request } from "express";
import { requireAuth } from "./security";

type AuditClient = Prisma.TransactionClient;

export async function recordAudit(
  tx: AuditClient,
  req: Request,
  action: string,
  resourceType: string,
  resourceId: string,
) {
  const auth = requireAuth(req);
  await tx.auditLog.create({
    data: {
      organizationId: auth.organizationId,
      actorId: auth.userId,
      action,
      resourceType,
      resourceId,
      requestId: req.requestId,
    },
  });
}