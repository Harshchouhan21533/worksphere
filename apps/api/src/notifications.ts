import { createHash } from "node:crypto";
import { Queue } from "bullmq";
import Redis from "ioredis";
import { config } from "./config";

export type NotificationJob = {
  organizationId: string;
  userId: string;
  idempotencyKey: string;
  message: string;
};

let connection: Redis | undefined;
let queue: Queue<NotificationJob> | undefined;

function getQueue() {
  connection ??= new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  queue ??= new Queue<NotificationJob>("notifications", { connection });
  return queue;
}

export async function enqueueNotification(job: NotificationJob) {
  const jobId = createHash("sha256").update(job.idempotencyKey).digest("hex");
  await getQueue().add("create", job, {
    jobId,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 1000,
    removeOnFail: false,
  });
}

export async function closeNotificationQueue() {
  await queue?.close();
  await connection?.quit();
  queue = undefined;
  connection = undefined;
}