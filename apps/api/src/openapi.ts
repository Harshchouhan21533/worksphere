const auth = [{ bearerAuth: [] }];
const ok = { "200": { description: "Successful response" } };
const created = { "201": { description: "Resource created" } };
const idParameter = (name: string) => ({
  in: "path",
  name,
  required: true,
  schema: { type: "string" },
});

export const openApi = {
  openapi: "3.1.0",
  info: {
    title: "WorkSphere API",
    version: "1.0.0",
    description: "Tenant-scoped project, task, collaboration, and analytics REST API.",
  },
  servers: [{ url: "http://localhost:4000/api/v1" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      refreshCookie: { type: "apiKey", in: "cookie", name: "refreshToken" },
    },
    schemas: {
      Error: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: { code: { type: "string" }, message: { type: "string" } },
            required: ["code", "message"],
          },
          requestId: { type: "string" },
        },
        required: ["error"],
      },
      Task: {
        type: "object",
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          status: { type: "string", enum: ["TODO", "IN_PROGRESS", "BLOCKED", "DONE"] },
          version: { type: "integer", description: "Send the current version to reject stale writes." },
        },
        required: ["id", "title", "status", "version"],
      },
    },
  },
  paths: {
    "/auth/register": {
      post: {
        tags: ["Authentication"],
        summary: "Create an organization and owner account",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "organization", "email", "password"],
                properties: {
                  name: { type: "string", minLength: 2 },
                  organization: { type: "string", minLength: 2 },
                  email: { type: "string", format: "email" },
                  password: { type: "string", minLength: 12 },
                },
              },
            },
          },
        },
        responses: { "200": { description: "Session created" }, "400": { description: "Invalid input" }, "409": { description: "Email already registered" } },
      },
    },
    "/auth/login": {
      post: {
        tags: ["Authentication"],
        summary: "Create a session",
        responses: { "200": { description: "Access token returned; refresh token is an HttpOnly cookie" }, "401": { description: "Invalid credentials" } },
      },
    },
    "/auth/refresh": {
      post: {
        tags: ["Authentication"],
        summary: "Rotate the refresh token",
        security: [{ refreshCookie: [] }],
        responses: { "200": { description: "New access and refresh tokens" }, "401": { description: "Invalid or reused refresh token" } },
      },
    },
    "/auth/accept-invitation": {
      post: {
        tags: ["Authentication"],
        summary: "Accept an invite and create or verify an account",
        responses: { "200": { description: "Session for the invited organization" }, "400": { description: "Invitation is invalid or expired" }, "401": { description: "Existing account credentials are invalid" } },
      },
    },
    "/auth/organizations": {
      get: {
        tags: ["Authentication"],
        security: auth,
        summary: "List the current user's organizations",
        responses: ok,
      },
    },
    "/auth/switch-organization": {
      post: {
        tags: ["Authentication"],
        security: auth,
        summary: "Switch tenant and rotate the refresh token",
        responses: { "200": { description: "Session for selected organization" }, "404": { description: "Membership not found" } },
      },
    },
    "/webhooks/provider": {
      post: {
        tags: ["Integrations"],
        summary: "Verify and idempotently record a provider event",
        parameters: [{
          in: "header",
          name: "X-WorkSphere-Signature",
          required: true,
          schema: { type: "string" },
          description: "Hex HMAC-SHA256 of the raw request body",
        }],
        responses: { "202": { description: "Event recorded" }, "200": { description: "Duplicate event acknowledged" }, "401": { description: "Signature invalid" } },
      },
    },
    "/projects": {
      get: {
        tags: ["Projects"],
        security: auth,
        parameters: [
          { in: "query", name: "page", schema: { type: "integer", minimum: 1 } },
          { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100 } },
        ],
        responses: ok,
      },
      post: {
        tags: ["Projects"],
        security: auth,
        responses: { ...created, "403": { description: "Manager role required" } },
      },
    },
    "/projects/{projectId}": {
      patch: {
        tags: ["Projects"],
        security: auth,
        parameters: [idParameter("projectId")],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["version"],
                properties: { version: { type: "integer" }, name: { type: "string" }, description: { type: "string" }, status: { type: "string" } },
              },
            },
          },
        },
        responses: { "200": { description: "Updated project" }, "409": { description: "Version conflict" } },
      },
    },
    "/projects/{projectId}/milestones": {
      get: { tags: ["Projects"], security: auth, parameters: [idParameter("projectId")], responses: ok },
      post: { tags: ["Projects"], security: auth, parameters: [idParameter("projectId")], responses: { ...created, "403": { description: "Manager role required" } } },
    },
    "/milestones/{milestoneId}": {
      patch: { tags: ["Projects"], security: auth, parameters: [idParameter("milestoneId")], responses: { "200": { description: "Milestone updated" }, "404": { description: "Not found" } } },
    },
    "/tasks": {
      get: {
        tags: ["Tasks"],
        security: auth,
        parameters: [
          { in: "query", name: "projectId", schema: { type: "string" } },
          { in: "query", name: "status", schema: { type: "string", enum: ["TODO", "IN_PROGRESS", "BLOCKED", "DONE"] } },
        ],
        responses: ok,
      },
      post: { tags: ["Tasks"], security: auth, responses: { ...created, "400": { description: "Validation failed" } } },
    },
    "/tasks/{taskId}": {
      patch: {
        tags: ["Tasks"],
        security: auth,
        parameters: [idParameter("taskId")],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["version"],
                properties: { version: { type: "integer" }, title: { type: "string" }, status: { type: "string" } },
              },
            },
          },
        },
        responses: { "200": { description: "Updated task" }, "409": { description: "Version conflict; reload before retrying" } },
      },
    },
    "/tasks/{taskId}/comments": {
      get: { tags: ["Collaboration"], security: auth, parameters: [idParameter("taskId")], responses: ok },
      post: { tags: ["Collaboration"], security: auth, parameters: [idParameter("taskId")], responses: { ...created, "400": { description: "Invalid comment" } } },
    },
    "/tasks/{taskId}/attachments": {
      get: { tags: ["Collaboration"], security: auth, parameters: [idParameter("taskId")], responses: ok },
      post: { tags: ["Collaboration"], security: auth, parameters: [idParameter("taskId")], responses: { ...created, "400": { description: "Invalid attachment metadata" } } },
    },
    "/invitations": {
      get: { tags: ["Organizations"], security: auth, responses: ok },
      post: { tags: ["Organizations"], security: auth, responses: { ...created, "403": { description: "Manager role required" } } },
    },
    "/workflow-rules": {
      get: { tags: ["Workflows"], security: auth, responses: ok },
      post: { tags: ["Workflows"], security: auth, responses: { ...created, "403": { description: "Manager role required" } } },
    },
    "/workflow-rules/{ruleId}": {
      patch: { tags: ["Workflows"], security: auth, parameters: [idParameter("ruleId")], responses: { "200": { description: "Workflow enabled state updated" } } },
    },
    "/notifications": {
      get: { tags: ["Notifications"], security: auth, responses: ok },
    },
    "/activity": {
      get: { tags: ["Collaboration"], security: auth, responses: ok },
    },
    "/audit-logs": {
      get: {
        tags: ["Audit"],
        security: auth,
        responses: { "200": { description: "Owner- or auditor-visible tenant audit history" }, "403": { description: "Role not allowed" } },
      },
    },
    "/events": {
      get: { tags: ["Real-time"], security: auth, responses: { "200": { description: "Tenant-scoped Server-Sent Events stream" } } },
    },
    "/analytics/summary": {
      get: { tags: ["Analytics"], security: auth, responses: ok },
    },
    "/analytics/project-health": {
      get: {
        tags: ["Analytics"],
        security: auth,
        parameters: [{ in: "query", name: "projectId", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "FastAPI project health metrics" }, "503": { description: "Analytics service unavailable" } },
      },
    },
    "/platform/organizations": {
      get: { tags: ["Platform"], security: auth, responses: { "200": { description: "Platform-admin organization overview" }, "403": { description: "Platform administrator role required" } } },
    },
  },
};
