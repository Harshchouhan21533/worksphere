import { createHmac, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { config } from "./config";
import { db } from "./db";

const eventSchema = z.object({
  organizationId: z.string().min(1).max(64),
  eventId: z.string().min(1).max(200),
  provider: z.string().min(1).max(80),
});

export const receiveWebhook: RequestHandler = async (req, res, next) => {
  if (!Buffer.isBuffer(req.body)) {
    res.status(400).json({ error: { code: "INVALID_WEBHOOK", message: "Expected a JSON request body" } });
    return;
  }
  const signature = req.header("x-worksphere-signature") ?? "";
  const expected = createHmac("sha256", config.webhookSecret).update(req.body).digest();
  const provided = /^[a-f0-9]{64}$/i.test(signature) ? Buffer.from(signature, "hex") : Buffer.alloc(0);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    res.status(401).json({ error: { code: "INVALID_SIGNATURE", message: "Webhook signature is invalid" } });
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(req.body.toString("utf8"));
  } catch {
    res.status(400).json({ error: { code: "INVALID_WEBHOOK", message: "Webhook body is not valid JSON" } });
    return;
  }
  const parsed = eventSchema.safeParse(payload);
  if (!parsed.success) {
    res.status(400).json({ error: { code: "INVALID_WEBHOOK", message: "Webhook event is invalid" } });
    return;
  }

  try {
    const organization = await db.organization.findUnique({
      where: { id: parsed.data.organizationId },
      select: { id: true },
    });
    if (!organization) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Organization not found" } });
      return;
    }
    await db.webhookEvent.create({ data: parsed.data });
    res.status(202).json({ received: true, duplicate: false });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }
    next(error);
  }
};
