# WorkSphere

A small, multi-tenant project and workflow workspace built with the required stack: Next.js/React/TypeScript, Express, PostgreSQL/Prisma, Redis/BullMQ, and a separate FastAPI analytics service.

## Run locally

Prerequisites: Node.js 22+, npm 10+, Python 3.12+, and Docker Compose.

```powershell
Copy-Item .env.example .env
# Replace the placeholder secrets in .env with unique random values.
docker compose up -d db redis
npm ci
python -m pip install -r requirements.txt
npm run db:generate
npm run db:migrate
npm run db:seed
```

In the first terminal run `npm run dev`. In a second terminal run `npm run dev:worker`. Open <http://localhost:3000>. The seeded development account is `owner@worksphere.local` / `WorkSphereDemo!2026`; never use it outside a local demo.

Alternatively, run the complete container stack with `docker compose up --build`. Once the API is healthy, seed the database with:

```powershell
docker compose exec api npm --workspace @worksphere/api run db:seed
```

The web app is at `http://localhost:3000`, the REST API at `http://localhost:4000`, Swagger UI at `http://localhost:4000/docs`, FastAPI docs at `http://localhost:8000/docs`, and FastAPI OpenAPI JSON at `http://localhost:8000/openapi.json`.

## Checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

The test command runs the Express boundary tests, React component tests, and Python unit/API tests. API tests that need PostgreSQL/Redis can be added against the Compose services; no external service is contacted by the current suite.

## What is implemented

- Organization signup, secure password hashing, short-lived JWT access tokens, rotating one-time refresh tokens in HttpOnly cookies, logout revocation, invitations, membership roles, and a separately provisioned platform-admin flag.
- Tenant-scoped organizations, projects, milestones, tasks/subtasks, comments, attachment metadata, workflow rules, notifications, activity timeline, and audit history.
- Backend authorization and input validation, paginated collection APIs, correlated request IDs, safe error responses, rate limits, readiness/liveness checks, and OpenAPI/Swagger.
- Task optimistic concurrency (`version`): stale writes receive HTTP 409 instead of silently overwriting one another. Task writes and their activity/audit records share a database transaction.
- Redis-backed SSE updates and BullMQ notifications with retries, retained failures, and deterministic job IDs. Notification persistence is idempotent by database key.
- FastAPI analytics endpoints with a shared service key, health checks, Pydantic validation, plus a streaming CSV metrics CLI.
- Dockerfiles, isolated Compose networks, persistent database/Redis volumes, a one-shot migration service, non-root app containers, and a GitHub Actions quality workflow.

## Service and data flow

```mermaid
flowchart LR
  Browser[Next.js and React] -->|HTTPS in deployment / REST| API[Express API]
  API -->|Prisma| DB[(PostgreSQL)]
  API -->|jobs and SSE| Redis[(Redis)]
  Worker[BullMQ worker] --> Redis
  Worker -->|idempotent notification records| DB
  API -->|service-key protected analytics| Py[FastAPI analytics]
```

PostgreSQL is the source of truth for users, organizations, memberships, projects, tasks, collaboration, and audit history. FastAPI computes analytics from a bounded request payload and does not own business data. Redis carries ephemeral live events and retryable jobs. Tenant IDs are applied to database queries; composite foreign keys prevent task, comment, and milestone rows from referencing another tenant's project/task.

```mermaid
erDiagram
  ORGANIZATION ||--o{ MEMBERSHIP : contains
  USER ||--o{ MEMBERSHIP : joins
  ORGANIZATION ||--o{ PROJECT : owns
  USER ||--o{ PROJECT : creates
  PROJECT ||--o{ TASK : contains
  TASK ||--o{ TASK : parent_of
  USER o|--o{ TASK : assigned
  TASK ||--o{ COMMENT : has
  USER ||--o{ COMMENT : writes
  TASK ||--o{ ATTACHMENT : references
  ORGANIZATION ||--o{ ACTIVITY_EVENT : records
  ORGANIZATION ||--o{ AUDIT_LOG : records
  ORGANIZATION ||--o{ WORKFLOW_RULE : configures
  ORGANIZATION ||--o{ NOTIFICATION : owns
```

## API examples

All business endpoints are under `/api/v1`. Authenticate with `Authorization: Bearer <accessToken>`; the refresh token is an HttpOnly cookie.

```http
POST /api/v1/auth/login
Content-Type: application/json

{"email":"owner@worksphere.local","password":"WorkSphereDemo!2026"}
```

```http
PATCH /api/v1/tasks/{taskId}
Authorization: Bearer <accessToken>
Content-Type: application/json

{"version":1,"status":"IN_PROGRESS"}
```

See [`docs/postman_collection.json`](./docs/postman_collection.json) for runnable requests and `/docs` for the live OpenAPI viewer. Webhook consumers send raw JSON with `X-WorkSphere-Signature: <hex HMAC-SHA256>` using `WEBHOOK_SECRET`; duplicate provider/event IDs are acknowledged without duplicate storage.

## Python export

```powershell
python -m worksphere_analytics.cli .\services\analytics\sample_activity.csv --format json
python -m worksphere_analytics.cli .\services\analytics\sample_activity.csv --format csv --output .\report.csv
```

The CLI streams rows rather than retaining the input dataset. The API accepts at most 10,000 tasks per analytics request; larger exports should use the CLI.

## Production and known limitations

Use unique secrets from a secret manager, `NODE_ENV=production`, HTTPS termination, a trusted reverse proxy, restricted firewall rules, managed backups with restore drills, monitoring/alerting, and reviewed resource limits before deployment. Compose binds development ports to loopback and keeps PostgreSQL/Redis on an internal network; it is a reproducible single-host setup, not a substitute for cloud deployment hardening.

The assignment requests third-party email, object storage, calendar, and (if billing is included) sandbox payments. This starter deliberately does **not** pretend those providers are integrated: invitation tokens are returned to the authorized manager instead of emailed, attachment records hold metadata only (no upload/download or object-store signing), and there is no calendar or payment provider. Notifications are in-app records, not email delivery. A live cloud deployment, domain, TLS certificate, production backup/restore evidence, and incident-drill evidence also require infrastructure and credentials not present in this workspace. The webhook receiver verifies signatures and idempotency but intentionally records events rather than executing provider-specific business actions.

Provision a platform administrator by setting `User.isPlatformAdmin=true` through a reviewed administrative database operation; never expose that flag in public registration. Do not use the demo credentials or placeholder secrets in production.

## Assessment guide

The main learner assessments are represented by the implementation and tests above. Review [`docs/operations.md`](./docs/operations.md) for deployment, backup/restore, and incident-drill steps. Provider integrations, actual binary attachment storage, full deployment evidence, and load/concurrency testing remain explicit follow-up work rather than claimed completed features.
