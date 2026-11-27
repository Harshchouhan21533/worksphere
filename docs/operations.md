# Operations and incident drills

## Secrets and deployment

1. Copy `.env.example` to a deployment secret store; replace every placeholder with an independently generated value. Do not commit the resulting `.env`.
2. Set `NODE_ENV=production`, `WEB_ORIGIN`, and the `NEXT_PUBLIC_API_URL` build argument to the deployed HTTPS origins. The API requires access, refresh, and webhook secrets in production.
3. Terminate TLS at a maintained reverse proxy, forward only the required web/API routes, and restrict `/docs` if the deployment policy requires it. Do not expose PostgreSQL or Redis to the public internet.
4. Put the API and worker on private networks with least-privilege database credentials. Restrict outbound access to approved integration providers when those are added.
5. Configure persistent storage and alerts for database capacity, API errors/latency, failed BullMQ jobs, Redis health, and backup age. Set resource limits and log retention for the host.
6. Apply migrations as a one-off release step (`npm run db:migrate`), then start API/worker replicas. Do not run multiple schema migrations concurrently.

## Backup and restore

For a single-host Compose installation, take a logical PostgreSQL backup to protected storage:

```powershell
cmd.exe /c "docker compose exec -T db pg_dump -U worksphere -Fc worksphere > worksphere.dump"
```

Keep encryption keys separate from backups, encrypt backup files at rest and in transit, and follow the retention policy for the real deployment. To rehearse restoration, restore into a separate disposable PostgreSQL instance and verify organization, membership, project, task, and audit-log counts before considering the backup valid. Do not restore over production during a drill. Redis is rebuildable job/event state; persistent volume settings are for restart safety, not a substitute for PostgreSQL backup.

## Incident drills

- **Concurrent task edit:** fetch a task and its `version`; send two PATCH requests with that same version. Exactly one update should succeed; the other returns `409 VERSION_CONFLICT`. Reload and retry with the new version. Confirm both the winning activity and audit event exist.
- **Duplicate notification retry:** enqueue the same notification idempotency key more than once. BullMQ job IDs and the database unique key should leave one notification record. Inspect retained failed jobs before controlled requeue.
- **Redis outage:** stop Redis in a non-production environment. `/ready` should fail, queue/event operations should report errors, and PostgreSQL records should remain authoritative. Restore Redis and verify worker recovery.
- **Analytics outage:** stop the analytics service. The Python-backed project-health API should return a safe `503 ANALYTICS_UNAVAILABLE`; core task reads/writes should remain independent.
- **Cross-tenant access:** create a second organization and use its bearer token against the first tenant's project/task IDs. Requests should appear not found; no record or event should be returned.
- **External mail/storage failure:** no mail or object-storage provider is wired in this starter. Do not simulate a successful delivery/upload. When adding a provider, add a timeout, retry policy, signature verification, idempotency key, failure alert, and regression test before enabling it.

Record incident time, request ID, affected tenant, observable error, root cause, mitigation, recovery check, and regression test for each drill. This repository contains the drill procedure, not evidence that a production exercise has been run.
