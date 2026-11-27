import { Worker } from "bullmq";
import Redis from "ioredis";
import { config } from "./config";
import { db } from "./db";
import type { NotificationJob } from "./notifications";

const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const worker = new Worker<NotificationJob>(
  "notifications",
  async ({ data }) => {
    await db.notification.upsert({
      where: { idempotencyKey: data.idempotencyKey },
      create: data,
      update: {},
    });
  },
  { connection, concurrency: 8 },
);

worker.on("failed", (job, error) => {
  console.error(JSON.stringify({ level: "error", jobId: job?.id, error: error.message }));
});
worker.on("completed", (job) => {
  console.log(JSON.stringify({ level: "info", jobId: job.id, message: "notification_recorded" }));
});

async function shutdown() {
  await worker.close();
  await connection.quit();
  await db.$disconnect();
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());