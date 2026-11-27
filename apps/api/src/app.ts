import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import Redis from "ioredis";
import swaggerUi from "swagger-ui-express";
import { authRouter } from "./auth.routes";
import { config } from "./config";
import { db } from "./db";
import { errorHandler } from "./errors";
import { openApi } from "./openapi";
import { apiRouter } from "./routes";
import { receiveWebhook } from "./webhook";

export const app = express();

app.disable("x-powered-by");
if (config.isProduction) app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader("x-request-id", req.requestId);
  next();
});
app.use("/api/v1", rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.post("/api/v1/webhooks/provider", express.raw({ type: "application/json", limit: "256kb" }), receiveWebhook);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.get("/openapi.json", (_req, res) => res.json(openApi));
app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApi, { customSiteTitle: "WorkSphere API" }));
app.get("/ready", async (_req, res) => {
  const redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 1000, maxRetriesPerRequest: 1 });
  try {
    await db.$queryRaw`SELECT 1`;
    await redis.connect();
    await redis.ping();
    res.json({ status: "ready" });
  } catch {
    res.status(503).json({ status: "not_ready" });
  } finally {
    if (redis.status === "ready") await redis.quit();
    else redis.disconnect();
  }
});
app.use("/api/v1/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }), authRouter);
app.use("/api/v1", apiRouter);
app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } }));
app.use(errorHandler);