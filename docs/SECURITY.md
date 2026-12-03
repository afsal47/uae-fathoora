# UAE-FATHOORA security controls

## Admin authentication

The browser **never** stores `ADMIN_API_KEY`.

1. Admin UI posts the key once to `POST /v1/admin/auth/login`.
2. API sets:
   - `eih_admin_session` — HttpOnly, SameSite, short-lived signed session
   - `eih_csrf` — readable CSRF cookie for double-submit protection
3. State-changing admin requests (POST/PATCH/PUT/DELETE) must send `x-csrf-token` matching `eih_csrf`.
4. `POST /v1/admin/auth/logout` invalidates the session and clears cookies.
5. Session TTL defaults to 8 hours (`ADMIN_SESSION_TTL_MS`).

`x-admin-key` / Bearer still works for Swagger and machine clients. The React admin UI uses cookies only.

Login is rate-limited (5 attempts / IP / minute).

### Local cookie tip

Use the Vite proxy (`VITE_API_URL` unset → `/v1`) so the UI and API appear same-origin. Cross-origin localhost cookies are unreliable without HTTPS + `SameSite=None`.

## ERP / invoice API auth (unchanged contract)

Source systems keep using:

- `x-api-key`
- optional `x-signature` + `x-timestamp` (HMAC-SHA256 of `${timestamp}.${JSON.stringify(body)}`)

Hardening:

- Timestamp skew window: 5 minutes past, 60 seconds future
- Replay rejection for the same apiKey+timestamp+signature within the window
- Per-API-key rate limit: 120 requests / minute
- Decrypted `apiSecret` is no longer attached to the request object

Rotate keys any time with Hub admin → Integrations → **Regenerate keys**. Update the source system immediately; old keys stop working.

## ASP outbound URL security

Before ASP network calls / when saving ASP API configs:

- Production (and PRODUCTION environment configs) require **HTTPS**
- Block localhost, private RFC1918, link-local, CGNAT, multicast, cloud metadata-style hosts
- Optional allowlist: `ASP_OUTBOUND_HOST_ALLOWLIST=asp.example.com,*.peppol.example`
- DNS resolution checked against blocked ranges (rebinding mitigation)
- Outbound `fetch` uses `redirect: 'error'` (no following unsafe redirects)

## CORS

- Production **requires** explicit `CORS_ORIGINS` (comma-separated). `*` is rejected.
- Credentialed cookies are enabled (`credentials: true`).

## Secrets encryption (AES-256-GCM)

| Environment | Key source |
|-------------|------------|
| Production | **Required** `SECRETS_MASTER_KEY` |
| Development | Existing `backend/.data/secrets.key` (compatibility), else `SECRETS_MASTER_KEY`, else auto-create file |

If you previously encrypted data with `.data/secrets.key` while also having an unused `SECRETS_MASTER_KEY` in `.env`, keep the file (dev) or set `SECRETS_MASTER_KEY` to that file’s contents before deleting it.

Encrypted values are stored as `enc:v1:<iv>:<tag>:<ciphertext>`.

### Backup

1. Store `SECRETS_MASTER_KEY` in a secrets manager (or encrypted backup).
2. Without this key, ASP credentials and integration secrets in the DB cannot be decrypted.
3. Do not commit `.data/secrets.key` or `.env`.

### Rotation

1. Schedule a maintenance window.
2. Generate a new master key; keep the old key available.
3. Re-save every ASP connection credential and regenerate every integration secret (or write a one-off re-encrypt script that decrypts with old key and encrypts with new).
4. Deploy the new `SECRETS_MASTER_KEY` to all app instances simultaneously.
5. Destroy the old key only after verifying decrypt + ASP submit + invoice HMAC still work.

## Other production controls

| Control | Behaviour |
|---------|-----------|
| Swagger `/docs` | Off in production unless `SWAGGER_ENABLED=true` |
| Security headers | `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production |
| SQL | Prisma parameterized queries only — no raw string SQL for user input |
| Logging | Do not log admin keys, API secrets, ASP credentials, or session tokens |

## Recommended production env

```env
NODE_ENV=production
ADMIN_API_KEY=<long-random>
ADMIN_SESSION_SECRET=<long-random>
ADMIN_SESSION_TTL_MS=28800000
SECRETS_MASTER_KEY=<long-random-hex>
CORS_ORIGINS=https://hub.example.com
COOKIE_SECURE=true
COOKIE_SAMESITE=None
HMAC_REQUIRED=true
ASP_OUTBOUND_HOST_ALLOWLIST=your-asp-host.example
SWAGGER_ENABLED=false
```

## Dependency vulnerabilities

Run periodically from `backend/` and `frontend/`:

```bash
npm audit
npm audit fix
```

Review breaking upgrades before applying them in production.

Known notes at hardening time:

- `body-parser` / `multer` advisories may clear with non-breaking `npm audit fix`
- Prisma `deepmerge-ts` / `effect` advisories often require Prisma 7 (`npm audit fix --force`) — treat as a planned upgrade, not an in-place security patch
