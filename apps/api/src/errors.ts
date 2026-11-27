import type { ErrorRequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { config } from "./config";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "REQUEST_FAILED",
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof SyntaxError && "status" in error && error.status === 400) {
    res.status(400).json({ error: { code: "INVALID_JSON", message: "Request body must be valid JSON" }, requestId: req.requestId });
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message }, requestId: req.requestId });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: error.issues.map(({ path, message, code }) => ({ path, message, code })),
      },
      requestId: req.requestId,
    });
    return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    res.status(409).json({ error: { code: "CONFLICT", message: "A record with these values already exists" }, requestId: req.requestId });
    return;
  }

  console.error(JSON.stringify({
    level: "error",
    requestId: req.requestId,
    error: error instanceof Error ? error.name : "UnknownError",
    message: !config.isProduction && error instanceof Error ? error.message : "request_failed",
  }));
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" }, requestId: req.requestId });
};