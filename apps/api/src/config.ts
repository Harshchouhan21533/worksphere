import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().default("postgresql://worksphere:worksphere@localhost:5432/worksphere"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  JWT_ACCESS_SECRET: z.string().min(32).optional(),
  JWT_REFRESH_SECRET: z.string().min(32).optional(),
  ANALYTICS_URL: z.string().url().default("http://localhost:8000"),
  ANALYTICS_API_KEY: z.string().min(32).optional(),
  WEBHOOK_SECRET: z.string().min(32).optional(),
});

const values = schema.parse(process.env);
const developmentSecret = "local-only-secret-change-before-deployment-32";

if (values.NODE_ENV === "production") {
  if (!values.JWT_ACCESS_SECRET || !values.JWT_REFRESH_SECRET || !values.WEBHOOK_SECRET || !values.ANALYTICS_API_KEY) {
    throw new Error("JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, WEBHOOK_SECRET, and ANALYTICS_API_KEY are required in production");
  }
  if (!values.WEB_ORIGIN.startsWith("https://")) {
    throw new Error("WEB_ORIGIN must use HTTPS in production");
  }
}

export const config = {
  ...values,
  accessSecret: values.JWT_ACCESS_SECRET ?? developmentSecret,
  refreshSecret: values.JWT_REFRESH_SECRET ?? `${developmentSecret}-refresh`,
  webhookSecret: values.WEBHOOK_SECRET ?? "local-webhook-secret-change-me",
  analyticsApiKey: values.ANALYTICS_API_KEY ?? "local-analytics-key-change-me",
  isProduction: values.NODE_ENV === "production",
};