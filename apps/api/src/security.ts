import type { NextFunction, Request, Response } from "express";
import { Role } from "@prisma/client";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { config } from "./config";
import { AppError } from "./errors";

type AccessClaims = JwtPayload & {
  sub: string;
  organizationId: string;
  role: Role;
  email: string;
  platformAdmin: boolean;
};

export function signAccessToken(user: { id: string; email: string; organizationId: string; role: Role; platformAdmin: boolean }) {
  return jwt.sign(
    { organizationId: user.organizationId, role: user.role, email: user.email, platformAdmin: user.platformAdmin },
    config.accessSecret,
    { subject: user.id, expiresIn: "15m", issuer: "worksphere" },
  );
}

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const [scheme, token] = (req.header("authorization") ?? "").split(" ");
  if (scheme !== "Bearer" || !token) return next(new AppError(401, "Authentication required", "UNAUTHENTICATED"));

  try {
    const claims = jwt.verify(token, config.accessSecret, { issuer: "worksphere" }) as AccessClaims;
    if (!claims.sub || !claims.organizationId || !Object.values(Role).includes(claims.role)) {
      throw new AppError(401, "Invalid access token", "UNAUTHENTICATED");
    }
    req.auth = {
      userId: claims.sub,
      organizationId: claims.organizationId,
      role: claims.role,
      email: claims.email,
      platformAdmin: claims.platformAdmin === true,
    };
    next();
  } catch {
    next(new AppError(401, "Invalid or expired access token", "UNAUTHENTICATED"));
  }
}

export function allowRoles(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      return next(new AppError(403, "You do not have permission to perform this action", "FORBIDDEN"));
    }
    next();
  };
}

export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth?.platformAdmin) {
    return next(new AppError(403, "Platform administrator access required", "FORBIDDEN"));
  }
  next();
}

export function requireAuth(req: Request) {
  if (!req.auth) throw new AppError(401, "Authentication required", "UNAUTHENTICATED");
  return req.auth;
}