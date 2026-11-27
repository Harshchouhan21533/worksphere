import Redis from "ioredis";
import { config } from "./config";

let publisher: Redis | undefined;

export async function publishOrganizationEvent(organizationId: string, event: object) {
  publisher ??= new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  await publisher.publish(`organization:${organizationId}`, JSON.stringify(event));
}

export function createEventSubscriber() {
  return new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
}

export async function closeEventPublisher() {
  await publisher?.quit();
  publisher = undefined;
}
