import type { Role } from "@prisma/client";

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; organizationId: string; role: Role; email: string; platformAdmin: boolean };
      requestId: string;
    }
  }
}

export {};