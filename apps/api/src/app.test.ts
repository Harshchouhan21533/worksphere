import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "./app";

describe("API boundary", () => {
  it("reports health and assigns a request id", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  it("rejects protected routes without a token", async () => {
    const response = await request(app).get("/api/v1/tasks");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
    expect(response.body.requestId).toBe(response.headers["x-request-id"]);
  });

  it("rejects unsigned webhooks and malformed JSON without exposing internals", async () => {
    const webhook = await request(app)
      .post("/api/v1/webhooks/provider")
      .set("content-type", "application/json")
      .send(JSON.stringify({ organizationId: "org-1", eventId: "evt-1", provider: "demo" }));
    expect(webhook.status).toBe(401);
    expect(webhook.body.error.code).toBe("INVALID_SIGNATURE");

    const invalidJson = await request(app)
      .post("/api/v1/auth/register")
      .set("content-type", "application/json")
      .send("{");
    expect(invalidJson.status).toBe(400);
    expect(invalidJson.body.error.code).toBe("INVALID_JSON");
  });
});
