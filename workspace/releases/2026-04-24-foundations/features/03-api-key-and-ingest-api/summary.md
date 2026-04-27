# Summary — Feature 03: API-Key Auth + Event Ingestion API

**Completed:** 2026-04-27
**Merged into main:** `a610033`
**Branch point:** `f6deab7`
**Worktree commits:** 5 task commits + 1 lint-fix commit = 6 commits on the merged branch

## Goal

Deliver the entire integration surface the client's SaaS backend talks to:
- per-project API-key issuance (sk_xxx, hashed, shown once) + Bearer guard
- `POST /v1/users`, `POST /v1/events`, `POST /v1/events/batch` returning 202 Accepted
- 5-minute idempotency deduper (Redis SETNX EX=300 keyed by `hash(user_id, event, timestamp)`)
- project-scoped token-bucket rate limiter at 1000 req/min
- async enqueue onto the `ingest` BullMQ queue
- consumer that upserts `TrackedUser`, merges `Trait` jsonb, appends `Event`
- GeoIP (ip-api.com) lazy lookup on first event for `TrackedUser.timezone`; UTC fallback; ingest never fails on GeoIP

## Scope

- `services/api/src/modules/api-keys/` — issuance, list, revoke; SHA-256 hashing; sk_xxx generator; JWT-guarded `/api/projects/:projectId/api-keys`.
- `services/api/src/modules/ingest/` — `/v1/*` controller, `ApiKeyGuard`, `IngestService` (Luxon timestamp normalization + dedupe + enqueue), BullMQ `IngestProcessor` (user.upsert + event.create handlers, $transaction).
- `services/api/src/common/redis/` — `RedisModule` with @Global ioredis client, extracted `parseRedisUrl` helper (also reused by QueuesModule).
- `services/api/src/common/rate-limit/` — `RateLimitService` (INCR + EXPIRE 70s, 1000/min) + `RateLimitGuard` (429 envelope + X-RateLimit-* headers).
- `services/api/src/common/idempotency/` — `IdempotencyService` (SETNX EX 300) + `dedupe-hash` (sha256 of `user|event|iso`).
- `services/api/src/common/geoip/` — `GeoIpService` (ip-api.com + AbortController 1.5s + LRU cache TTL 1h) + `private-ip` helper (skips RFC1918, loopback, link-local, IPv6-mapped).
- `services/api/src/common/zod/` — small `ZodValidationPipe` mapping Zod issues to the standard `{errors:[{code,message,field?}]}` envelope.
- `services/api/prisma/` — `ApiKey`, `TrackedUser`, `Event` models + migration `0004_api_key_tracked_user_event` (CITEXT for email, TIMESTAMPTZ throughout, JSONB for traits/properties, two new Postgres enums).
- `services/api/src/main.ts` — `setGlobalPrefix('api', { exclude: [{ path: 'v1/(.*)', method: RequestMethod.ALL }] })` + `app.set('trust proxy', true)` for client IP propagation.
- `services/api/src/common/http-error.filter.ts` — small fix to pass through pre-formatted `{errors:[]}` envelopes thrown by the new guards/pipe.

## Tasks (in execution order — task 03 ran before 02 since it had no deps)

| # | Task | SHA | Notes |
|---|------|-----|-------|
| 1 | `task-01-prisma-schema-and-migration` | `4d15959` | ApiKey + TrackedUser + Event + LifecycleStage/ApiKeyStatus enums + migration 0004 + int-spec |
| 2 | `task-03-redis-rate-limit-and-idempotency-primitives` | `1f31f52` | RedisModule + RateLimit + Idempotency; parseRedisUrl extracted; ioredis-mock added |
| 3 | `task-02-api-key-module-issuance-revocation` | `50611d7` | ApiKeyService + Controller; ProjectsService exported from ProjectsModule; 12 unit + 7 e2e tests |
| 4 | `task-04-ingest-controller-with-guard-and-bullmq-enqueue` | `7cf64a5` | `/v1/*` IngestController, ApiKeyGuard, ZodValidationPipe, BullMQ enqueue, HttpErrorFilter envelope passthrough fix; 7 unit + 13 e2e tests |
| 5 | `task-05-ingest-worker-and-geoip` | `6aa0b05` | IngestProcessor (concurrency 10) + GeoIpService (LRU + AbortController) + private-ip helper; 18 unit tests |
| — | hook-gate fix | `60e6b6f` | 54 lint errors auto-fixed (52 via eslint --fix; 2 manual: unused imports + 1 unsafe-assignment); commit appended (not amended) |

## Hook gate

Pre-commit (`lint-staged + turbo lint + turbo check-types`) failed on the first amend attempt with **54 errors**:
- ~38 prettier formatting issues (auto-fixable)
- ~14 `@typescript-eslint/no-unnecessary-type-assertion` (Prisma Json `as object` casts; auto-fixable)
- 2 unused imports + 1 unsafe-assignment (manual fixes)

Solo hook-gate agent ran `eslint --fix` to resolve 52 errors and made 3 small manual fixes for the rest. No disabled rules. Final passing SHA: `60e6b6f` (added as a separate commit on top of task-05's `6aa0b05`, not amended).

## Verification

`verification.md`: **passed: true** for all 6 success criteria + the three business rules (idempotency, rate limit, logger redaction).

- ApiKey lifecycle: 12 e2e tests pass.
- /v1/* endpoints + ApiKeyGuard + BullMQ enqueue + idempotency + rate-limit: 13 ingest-v1 e2e tests pass in isolation.
- IngestProcessor + GeoIP: ~18 unit tests pass.
- Type check + lint: GREEN at HEAD (proven by hook gate).
- Pre-existing `services/api/src/main.e2e-spec.ts` failure (raw PrismaService → ECONNREFUSED localhost:5432) is out-of-scope.

## Decisions worth surfacing

- **`/v1/*` bypasses the `/api` global prefix** — `setGlobalPrefix('api', { exclude: [{path:'v1/(.*)', method: ALL}] })`. Matches Stripe/Postmark conventions and the literal feature spec wording. Internal dashboard API still under `/api/*`. Confirmed with the user before execution.
- **Trait storage as a single JSONB column** on `tracked_users` (not a separate `traits` row table). Spread-merges on upsert. Matches `TrackedUserUpsertDto.traits: Record<string, unknown>` from feature 01.
- **API key format**: `sk_<32 base62 chars>` (35 total). SHA-256 `key_hash` + `last_4` stored. Plaintext returned ONCE on issuance.
- **Order per `/v1/*` request**: `ApiKeyGuard → RateLimitGuard → IdempotencyService.tryClaim → enqueue`. Idempotent dupes still count toward the 1000/min budget (Stripe semantics).
- **GeoIP fail-open contract**: `GeoIpService.resolveTimezone()` NEVER throws (all error paths return null). Processor wraps the call in try/catch as defense-in-depth. Private IPs short-circuited (no quota burn).
- **Validation**: Zod DTOs from `@ai-revenue-manager/shared` via a small `ZodValidationPipe` (avoids duplicate schemas in class-validator); class-validator still used for the JWT-guarded `IssueApiKeyDto`.
- **Worker colocation**: `IngestProcessor` runs in the same Nest process as HTTP. Splitting into a standalone worker process is straightforward (NestJS standalone application) and deferred until ops needs it.
- **Trust proxy enabled** so `req.ip` honors `X-Forwarded-For` in production behind nginx.
- **`ProjectsService` now exported** from `ProjectsModule` so `ApiKeysModule` can call `getOwned()` for ownership checks.
- **`parseRedisUrl` extracted** to `common/redis/parse-redis-url.ts` and reused by both `RedisModule` and `QueuesModule`.

## Risks called out (carried forward to follow-ups)

1. GeoIP free tier (45 req/min/IP) may exhaust for hot paths — fail-open to UTC keeps ingest alive but degrades data quality. Production should consider MaxMind GeoLite2 (offline DB).
2. Token bucket has 1-minute reset granularity (a burst at minute boundary can briefly allow ~2000 req in 2s). If smoother enforcement is needed, switch to sliding-window-counter.
3. Redis SETNX without AOF means a Redis flush would briefly admit duplicate events within the 5-min window. Production should enable AOF.
4. BullMQ Processor colocated with HTTP. If event volume scales 10×, the worker will starve API requests. Splitting into a dedicated worker process is straightforward and deferred.
5. Trait JSONB merge is shallow (spread). Nested trait keys (e.g. `address.city`) will be REPLACED, not merged. Confirmed flat per `TrackedUserUpsertDto`; flag if downstream features need nested traits.
6. Logger redaction was confirmed present for `req.headers.authorization`. Worth re-checking redact paths when feature 09 (reply handling) introduces inbound webhook bodies.

## Follow-ups (NOT in this feature)

- Lifecycle state machine for `TrackedUser.lifecycleStage` mutation on event ingest → feature 04.
- Dashboard UI for API-key management → feature 10.
- KB/RAG layer that the AI engine reads → feature 05.
- Sliding-window rate limiter (if needed under burst loads).
- Standalone worker process for `IngestProcessor` (if/when colocation becomes a bottleneck).
- Switch GeoIP to MaxMind GeoLite2 for production (no rate limits, offline lookup).
