# How UAE-FATHOORA works

This note is for developers joining the project. It explains who talks to whom, what the admin screens mean, and where the code lives.

- Source-system integration (credentials, payload, status, retry): [SOURCE-SYSTEM-INTEGRATION-GUIDE.md](./SOURCE-SYSTEM-INTEGRATION-GUIDE.md)

## What this system is

UAE-FATHOORA is a multi-tenant e-invoicing hub. A source system (for example IBMS) sends an invoice as JSON. The hub stores it, builds Peppol PINT-AE XML, and posts that XML to the tenant’s Access Point (ASP). The ASP is the service that delivers the invoice onward (Peppol / FTA). The source system learns the result by **polling** Hub status APIs.

```
Source system                Hub                         Access Point
(IBMS, POS, …)               (this repo)                 (tenant’s ASP)

POST /v1/invoices  ───────▶  save invoice
  JSON                         assign inv-N
  x-api-key                    build PINT-AE XML
                               POST JSON ───────────────▶  aspBaseUrl
                               (XML as base64Document)
                               ◀──────── status / trackingId
GET  /v1/invoices/.../status ◀─ refreshed status (Hub may poll ASP)
```

There are two apps in this repo:

| Folder | What it is | Default URL |
|--------|------------|-------------|
| `backend` | NestJS API | `http://localhost:3004` (prefix `/v1`, Swagger at `/docs`) |
| `frontend` | React admin dashboard | Vite dev server. It calls the API using `VITE_API_URL`. |

Production API used by source systems: `https://api.uaefathoora.ikeypos.com/v1`.

## The three names people mix up

These are different records. Getting them wrong is the usual reason a source system gets 403 or “integration not found”.

| Name | Where you see it | What it is |
|------|------------------|------------|
| Tenant code | Tenants page, and the dropdown on Integrations (`SAMPLE — test`) | The company on the hub. `SAMPLE` is the code. `test` is only the display name. |
| Integration code | Integrations table, column **Code** (`SSAAMMPPLE`) | The source system’s login on that tenant. The invoice body field `sourceSystem` must match this code. |
| Integration name | Integrations table, column **Name** (`SampleData`) | A label for humans. The API does not use it. |

One tenant can have several integrations (one per source system). The API key belongs to one integration, so it also belongs to one tenant.

When the source system posts an invoice:

- `tenantCode` must be the tenant code (`SAMPLE`).
- `sourceSystem` must be the integration code (`SSAAMMPPLE`).
- Header `x-api-key` must be that integration’s key.

The hub rejects the call if `sourceSystem` does not match the integration that owns the API key.

## What the admin dashboard does

Sign-in uses the hub admin key (`ADMIN_API_KEY` in `backend/.env`). The browser posts it once to `POST /v1/admin/auth/login` and then uses an HttpOnly session cookie (plus CSRF). The key is **not** stored in localStorage. Source systems never use it. See [SECURITY.md](./SECURITY.md).

| Page | Route | What you do there |
|------|-------|-------------------|
| Dashboard | `/` | Counts and recent invoices |
| Tenants | `/tenants` | Register a company; manage **Legal entities** under each tenant |
| Integrations | `/integrations` | Pick a tenant, create source system, **link a legal entity**, copy API key/secret once |
| ASP Providers | `/asp-providers` | Provider master + API config. Ready = ACTIVE + registered adapter |
| ASP Connections | `/asp-connections` | Legal entity → ASP credentials (encrypted). Required before invoice submit |
| Invoices | `/invoices` | Read status, amounts, and submission detail. Invoices are created by the API, not by this page. |

Professional routing: invoice → Integration → Legal entity (`legalEntityCode` or integration link) → ACTIVE ASP connection → adapter. Do not put ASP credentials on the tenant.

The hub URL is **not** stored on the integration. Each source system keeps it in its own environment.

## How a source system is configured

On the source system (not in this repo), set:

```env
EINVOICE_HUB_URL=https://api.uaefathoora.ikeypos.com/v1
EINVOICE_API_KEY=key_...
EINVOICE_API_SECRET=secret_...
EINVOICE_TENANT_CODE=SAMPLE
EINVOICE_SOURCE_SYSTEM=SSAAMMPPLE
```

`EINVOICE_HUB_URL` must end with `/v1`. The create call is `POST {EINVOICE_HUB_URL}/invoices`.

For a hub running on your machine, use `http://localhost:3004/v1`. Restart the source system after changing this file.

The API key and secret are created on the Integrations page (**Regen Keys** replaces them). Copy them into the source system `.env`. Do not commit them.

Status is by polling only (`GET /v1/invoices/status` or `GET /v1/invoices/:id/status`). ASP re-pass / retry endpoints are removed — invoices may only be submitted once (Source System → Hub → ASP).

## What happens when an invoice is posted

1. `InvoicesController` checks `x-api-key` and that `sourceSystem` matches that integration.
2. `InvoicesService` loads the tenant by `tenantCode` and the integration by `sourceSystem`.
3. The same `idempotencyKey` returns the existing invoice instead of creating a second one.
4. Line `unitPrice` from the source system is **tax-inclusive**. The hub stores the Peppol net unit price. Example: `105` at 5% VAT becomes net `100`, tax `5`, total `105`.
5. The source document number (`sourceSystemDCNoteId`, or the older `sourceSystemCreditNoteId` / `invoiceNumber`) is saved as the IBMS DC note. It is not the Peppol id.
6. The hub assigns the next Peppol number for that tenant: `inv-1`, `inv-2`, and so on (`tenants.invoiceSequence`).
7. The invoice is saved as `QUEUED` and a job is added.
8. The worker builds PINT-AE XML. `EvatraAdapter` logs in at `{origin}/auth/login` with the tenant ASP API key and tenant email, then POSTs the document to `aspBaseUrl`. The header is `R-Auth` with the returned JWT. The XML is Base64 in `base64Document`, and the same API key is the body field `apiKey`.
9. Status moves through `QUEUED` → `SUBMITTING` → `SUBMITTED` → `ACCEPTED` / `COMPLETED` or `REJECTED`. Evatra `COMPLETED` is stored as hub `COMPLETED`. A transport or ASP error becomes `FAILED`.
10. After submit, the hub stores the ASP `trackingId`. Source systems poll status; Hub may poll ASP on that refresh (`POST /v1/invoices/:id/sync-status`). There is no ASP re-pass path after a first submission.

## Invoice numbers

| Field | Who sets it | Example | Meaning |
|-------|-------------|---------|---------|
| `invoiceNumber` | Hub | `inv-12` | Peppol document id (`cbc:ID`) |
| `sourceSystemDCNoteId` | Source system | `119` | IBMS DC note / source document number |
| `id` | Database | `42` | Numeric primary key. Use this in hub URLs. |

## Queue

Invoice submission runs through BullMQ when Redis is configured. Exhausted failures are copied to a dead-letter queue (`invoice-submission-dlq`). Admin health: `GET /v1/admin/queue/health`. Full ops guide: [QUEUE-OPERATIONS.md](./QUEUE-OPERATIONS.md).

| `QUEUE_MODE` | Behaviour |
|--------------|-----------|
| `bullmq` | Jobs go to Redis. Redis must be running at `REDIS_HOST` / `REDIS_PORT` (default `127.0.0.1:6379`). Production refuses silent fallback if Redis is missing. |
| `inline` | Jobs run inside the API process. Use this on a machine with no Redis. A restart drops work that has not finished. |
| unset, and no Redis host | Same as `inline` in non-production only. |

`ECONNREFUSED 127.0.0.1:6379` means the API is in BullMQ mode and Redis is not running. Start Redis, or set `QUEUE_MODE=inline` and restart the API.

Job ids use a hyphen (`invoice-12`), not a colon. Redis rejects custom ids that contain `:`. For ambiguous outcomes use `POST /v1/admin/invoices/:id/reconcile-submission` or `attach-tracking-id` — never blind requeue to ASP.

## Hub environment

Copy these into `backend/.env`. Do not commit real values.

| Variable | Purpose |
|----------|---------|
| `PORT` | API port. Local default is `3004`. |
| `DATABASE_URL` | SQL Server connection string (database `UAE_FATHOORA`). |
| `ADMIN_API_KEY` | Dashboard login secret. Browser exchanges it for a session cookie; do not put this in frontend code. |
| `ADMIN_SESSION_SECRET` | Optional dedicated signer for admin session cookies (defaults from `ADMIN_API_KEY`). |
| `ADMIN_SESSION_TTL_MS` | Admin session lifetime (default 8 hours). |
| `HMAC_REQUIRED` | `false` skips `x-signature` / `x-timestamp`. Set `true` when the source system signs requests. |
| `SECRETS_MASTER_KEY` | **Required in production.** Encrypts ASP keys and integration secrets. Every server that uses this database must use the same key. |
| `CORS_ORIGINS` | Comma-separated browser origins. **Required in production.** Empty allows all only in development. |
| `COOKIE_SECURE` / `COOKIE_SAMESITE` | Cookie flags for cross-site admin UI (production typically `true` / `None`). |
| `ASP_OUTBOUND_HOST_ALLOWLIST` | Optional comma-separated ASP host allowlist (`*.example.com` supported). |
| `SWAGGER_ENABLED` | Set `true` to expose `/docs` in production (off by default when `NODE_ENV=production`). |
| `QUEUE_MODE` | `bullmq` or `inline`. |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_URL`, `REDIS_PASSWORD`, `REDIS_TLS` | Redis for BullMQ. |
| `QUEUE_ATTEMPTS`, `QUEUE_BACKOFF_MS`, `QUEUE_JOB_TIMEOUT_MS`, `QUEUE_LOCK_DURATION_MS`, `QUEUE_CONCURRENCY` | BullMQ retry / timeout / worker tuning. See [QUEUE-OPERATIONS.md](./QUEUE-OPERATIONS.md). |

Frontend `frontend/.env` (local — prefer Vite proxy so session cookies work):

```env
# leave VITE_API_URL unset to use /v1 via Vite proxy
```

Production (cross-origin API):

```env
VITE_API_URL=https://api.uaefathoora.ikeypos.com
```

The frontend adds `/v1` if you omit it. Restart Vite after changing this file. Full security notes: [SECURITY.md](./SECURITY.md).

## Run it locally

```bash
# API
cd backend
npm install
npx prisma generate --schema prisma/schema.prisma
npm run start:dev

# Admin UI (second terminal)
cd frontend
npm install
npm run dev
```

Prisma models all live in `backend/prisma/schema.prisma`. On a Linux server, generate the client there (`binaryTargets` includes Debian OpenSSL 3). Do not copy a Windows-generated Prisma client onto the VPS.

If `npm run start:dev` crashes with `Cannot find module './app.controller'`, stop every watch process, delete `backend/dist`, and start one watch again. Two watches deleting `dist` at the same time leave a half-written build.

## Where to change things

| You want to… | Look here |
|--------------|-----------|
| Accept a new invoice field | `backend/src/invoices/dto/create-invoice.dto.ts` |
| Save or price an invoice | `backend/src/invoices/invoices.service.ts` |
| Peppol XML / payload | `backend/src/asp/pint-ae-xml.builder.ts`, `pint-ae-payload.builder.ts` |
| How XML is posted to the ASP | `backend/src/asp/providers/evatra/evatra.adapter.ts` |
| API key check | `backend/src/auth/api-key.guard.ts` |
| Admin key check | `backend/src/auth/admin-auth.guard.ts` |
| Queue / DLQ / health | `backend/src/queue/queue.service.ts`, `admin-queue.controller.ts` |
| Queue recovery runbook | `docs/QUEUE-OPERATIONS.md` |
| Status poll / ASP retry for source systems | `backend/src/invoices/invoices.controller.ts` |
| Admin screens | `frontend/src/pages/` |
| Source-system integration guide | `docs/SOURCE-SYSTEM-INTEGRATION-GUIDE.md` |

Invoice submit uses the registered Nest ASP adapter for the connection (e.g. `EvatraAdapter`). The provider code on the connection selects the adapter. The URL that receives the JSON envelope is the ASP API config base URL + submit path. The Peppol XML is inside `base64Document`.
