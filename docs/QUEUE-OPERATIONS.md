# Queue operations (BullMQ + Redis)

Invoice ASP submission jobs run on BullMQ when `QUEUE_MODE=bullmq`. This document covers production settings, dead-letter handling, and recovery after Redis outages.

## Modes

| Mode | When | Durability |
|------|------|------------|
| `bullmq` | Redis configured (`REDIS_URL` or `REDIS_HOST`) | Jobs survive API restarts. Redis is the job store. |
| `inline` | `QUEUE_MODE=inline`, or non-production without Redis | Jobs run in-process. A restart drops unfinished work. **SQL invoice + events remain the source of truth.** |

In **production**, `QUEUE_MODE=bullmq` without Redis **fails fast** (no silent inline fallback).

## Production Redis / BullMQ settings

```env
QUEUE_MODE=bullmq
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
# REDIS_PASSWORD=
# REDIS_TLS=true
# or: REDIS_URL=rediss://:password@redis.example:6380

QUEUE_ATTEMPTS=5
QUEUE_BACKOFF_MS=10000
QUEUE_JOB_TIMEOUT_MS=120000
QUEUE_LOCK_DURATION_MS=180000
QUEUE_CONCURRENCY=2
QUEUE_REMOVE_ON_COMPLETE=200
QUEUE_REMOVE_ON_FAIL=500
```

| Setting | Meaning |
|---------|---------|
| `QUEUE_ATTEMPTS` | Max tries per job (exponential backoff between tries). |
| `QUEUE_BACKOFF_MS` | Base delay; delays grow ~10s → 20s → 40s → … |
| `QUEUE_JOB_TIMEOUT_MS` | Soft timeout per attempt. |
| `QUEUE_LOCK_DURATION_MS` | Worker lock; must be **greater than** job timeout. |
| `QUEUE_CONCURRENCY` | Parallel jobs per worker process. |

Queues:

- Main: `invoice-submission` (job id `invoice-{hubId}`)
- Dead letter: `invoice-submission-dlq` (job id `dlq-invoice-{hubId}`)

Duplicate producers reuse the same job id, so concurrent enqueue of the same invoice does not create two active jobs. DB `updateMany` claim also prevents two workers from POSTing the same invoice to ASP.

## Failure path

1. Attempt fails → BullMQ retries with exponential backoff.
2. Attempts exhausted → job stays in BullMQ **failed** list **and** is copied to the **DLQ**.
3. Invoice row + `invoice_events` (including `QUEUE_DEAD_LETTERED`) stay in SQL — nothing is silently deleted.
4. ASP re-pass is **disabled**: `FAILED` / `REJECTED` invoices are never requeued to ASP. Only Source System → Hub → ASP first-pass submit is allowed.
5. Ambiguous ASP outcomes (`SUBMISSION_UNKNOWN`) **must not** be retried blindly. Call reconcile first (`POST /v1/admin/invoices/:id/reconcile-submission`) or attach a known ASP `trackingId`.

## Admin APIs

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/v1/admin/queue/health` | Mode, Redis ping, counts, recent failures, config |
| `GET` | `/v1/admin/queue/jobs?bucket=` | `waiting` / `active` / `completed` / `failed` / `delayed` / `permanently_failed` |
| `POST` | `/v1/admin/queue/recovery/run` | One auto-recovery sweep (reconcile unknowns, orphan `QUEUED`, stuck `SUBMITTING`) |
| `POST` | `/v1/admin/invoices/:id/reconcile-submission` | Resolve `SUBMISSION_UNKNOWN` (no blind resubmit) |
| `POST` | `/v1/admin/invoices/:id/attach-tracking-id` | Attach ASP `trackingId`, then reconcile |
| `POST` | `/v1/admin/invoices/:id/sync-status` | Poll ASP status for one invoice |

Health counts:

- **waiting / delayed** — not yet running
- **active** — worker holds the lock
- **completed / failed** — BullMQ history (bounded by remove-on-*)
- **permanentlyFailed** — DLQ entries

Each job view includes attempts, last failure reason, and timestamps when available.

## Recovery after Redis restart / temporary outage

### What is safe

- Jobs already written to Redis **before** the outage remain after Redis comes back (AOF/RDB depending on Redis config). Prefer Redis persistence (`appendonly yes`) in production.
- Invoice status and history in **SQL Server** are independent of Redis. Use them to find work that still needs first-pass ASP submission (`QUEUED`).

### During an outage

1. New `enqueue` calls may fail while Redis is down — callers should surface the error; do not assume the job was queued.
2. Workers stop processing until Redis reconnects (ioredis retry strategy).
3. Do **not** flip production to `inline` temporarily unless you accept losing in-flight jobs on API restart.

### After Redis is healthy again

1. Check `GET /v1/admin/queue/health` — `redis.connected` should be `true`; review `failed` and `permanentlyFailed`.
2. For invoices stuck `QUEUED` with no active job, run `POST /v1/admin/queue/recovery/run` (or wait for the auto-recovery sweeper).
3. For `FAILED` / `REJECTED`, do **not** re-pass to ASP. Fix data upstream and create a new invoice submission if needed.
4. For `SUBMISSION_UNKNOWN`, run **reconcile-submission** / **attach-tracking-id** / **sync-status**. Never blind-retry.

### Worker crash mid-job

- BullMQ marks the lock stalled and retries (up to `maxStalledCount`) if the process died before completion.
- The DB claim (`SUBMITTING`) plus submittable-status checks prevent a second ASP POST while status is not retry-eligible.
- If a crash left `SUBMITTING` with no worker, ops should investigate / reconcile rather than force-resubmit when ASP outcome is unclear.

## Automated recovery (preferred)

A background sweeper (`QueueRecoveryService`) runs by default for safe first-pass recovery only. It never re-passes `FAILED` / `REJECTED` to ASP.

| Case | Automation | Blind ASP resubmit? |
|------|------------|---------------------|
| BullMQ attempt failures (before first ASP accept) | Built-in retries + backoff | Transport retries only; no ASP re-pass after confirmed outcome |
| `SUBMISSION_UNKNOWN` + trackingId | Auto **reconcile** (poll ASP) | No |
| `SUBMISSION_UNKNOWN` without trackingId | Left unresolved; logged | No |
| `FAILED` / `REJECTED` | Not requeued (ASP re-pass disabled) | No |
| Orphan `QUEUED` (no Redis job) | Auto re-enqueue first-pass | N/A (not yet submitted) |
| Stuck `SUBMITTING` + trackingId | Auto ASP status sync | No |
| Stuck `SUBMITTING` without trackingId | Move to `SUBMISSION_UNKNOWN` | No |

```env
QUEUE_AUTO_RECOVERY_ENABLED=true
QUEUE_AUTO_RECOVERY_INTERVAL_MS=60000
QUEUE_AUTO_RECOVERY_BATCH_SIZE=25
QUEUE_ORPHAN_QUEUED_MIN_AGE_MS=120000
QUEUE_STUCK_SUBMITTING_MS=600000
```

Trigger one sweep now: `POST /v1/admin/queue/recovery/run`  
Last run summary is included on `GET /v1/admin/queue/health` → `autoRecovery`.

## Manual recovery playbook (when automation cannot finish)

```text
Redis back up
  → GET /admin/queue/health (check autoRecovery.lastResult)
  → POST /admin/queue/recovery/run   # optional force sweep
  → remaining permanently_failed:
       SUBMISSION_UNKNOWN (no trackingId) → investigate ASP / attach-tracking-id / support
       FAILED / REJECTED → fix upstream; create a new invoice (no ASP re-pass)
```

## Related code

| Area | Path |
|------|------|
| Queue service | `backend/src/queue/queue.service.ts` |
| Admin queue API | `backend/src/queue/admin-queue.controller.ts` |
| Worker + ASP submit | `backend/src/invoices/invoice-processing.service.ts` |
| Hub overview | [HOW-THE-HUB-WORKS.md](./HOW-THE-HUB-WORKS.md) |
