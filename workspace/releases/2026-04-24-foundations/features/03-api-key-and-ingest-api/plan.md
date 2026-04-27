# Plan — Feature 03: API-Key Auth + Event Ingestion API

**Generated:** 2026-04-27 by plan agent (model: opus, per `config.yaml` `agents.plan`)
**Worktree:** `../.ai-followups-worktrees/03-api-key-and-ingest-api`
**Branch:** `feature/03-api-key-and-ingest-api`
**Branch point:** `f6deab7`

---

## Tasks

```yaml
tasks:
  - id: task-01-prisma-schema-and-migration
    title: "Add ApiKey, TrackedUser, Event models + 0004 migration"
    description: |
      Extend services/api/prisma/schema.prisma with three new models and two new enums.
      Generate migration `0004_api_key_tracked_user_event` whose SQL mirrors the schema (style
      follows 0003).

      Schema additions (camelCase in Prisma, snake_case in DB via @map):

        enum ApiKeyStatus { active, revoked }   @@map("api_key_status")
        enum LifecycleStage { signed_up, onboarding, activated, converted, at_risk, churned, unsubscribed } @@map("lifecycle_stage")

        model ApiKey {
          id         String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
          projectId  String   @map("project_id") @db.Uuid
          name       String
          keyHash    String   @unique @map("key_hash")
          last4      String   @map("last_4")
          status     ApiKeyStatus @default(active)
          createdAt  DateTime @default(now()) @map("created_at") @db.Timestamptz
          revokedAt  DateTime? @map("revoked_at") @db.Timestamptz
          project    Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
          @@index([projectId])
          @@map("api_keys")
        }

        model TrackedUser {
          id              String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
          projectId       String   @map("project_id") @db.Uuid
          externalUserId  String   @map("external_user_id")
          email           String?  @db.Citext
          timezone        String?
          traits          Json     @default("{}") @db.JsonB
          lifecycleStage  LifecycleStage @default(signed_up) @map("lifecycle_stage")
          engagementScore Int      @default(0) @map("engagement_score")
          createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz
          updatedAt       DateTime @updatedAt        @map("updated_at") @db.Timestamptz
          lastEventAt     DateTime? @map("last_event_at") @db.Timestamptz
          project         Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
          events          Event[]
          @@unique([projectId, externalUserId])
          @@index([projectId, lastEventAt])
          @@map("tracked_users")
        }

        model Event {
          id             String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
          trackedUserId  String   @map("tracked_user_id") @db.Uuid
          projectId      String   @map("project_id") @db.Uuid
          name           String
          properties     Json     @default("{}") @db.JsonB
          occurredAt     DateTime @map("occurred_at") @db.Timestamptz
          receivedAt     DateTime @default(now()) @map("received_at") @db.Timestamptz
          trackedUser    TrackedUser @relation(fields: [trackedUserId], references: [id], onDelete: Cascade)
          project        Project     @relation(fields: [projectId], references: [id], onDelete: Cascade)
          @@index([projectId, occurredAt])
          @@index([trackedUserId, occurredAt])
          @@map("events")
        }

      Add inverse relations on Project (apiKeys, trackedUsers, events).
      LifecycleStage enum values MUST match packages/shared/src/types/lifecycle.ts.
      Generate hand-written migration 0004 SQL (CREATE TYPE, CREATE TABLE x3, indices, FKs).
      Run `pnpm --filter @ai-revenue-manager/api db:generate` to verify schema parses.
    files:
      - services/api/prisma/schema.prisma
      - services/api/prisma/migrations/0004_api_key_tracked_user_event/migration.sql
    depends_on: []
    verification: |
      - `pnpm --filter @ai-revenue-manager/api db:generate` succeeds
      - prisma client exposes ApiKey, TrackedUser, Event types
      - inverse Project relations compile
      - lifecycle_stage enum values match LifecycleStage shared enum
    test_spec: |
      - services/api/src/database/api-key-tracked-user-event.int-spec.ts (or co-located): integration spec following the pattern of founder-project-schema.int-spec.ts (skips when no local DATABASE_URL):
        * creates ApiKey row, enforces unique key_hash, cascades on Project delete
        * creates TrackedUser row, enforces unique (project_id, external_user_id), allows reuse across projects
        * creates Event row, cascades on TrackedUser delete
        * lifecycle_stage default = 'signed_up'; engagement_score default = 0; traits default = {}

  - id: task-02-api-key-module-issuance-revocation
    title: "ApiKeyModule: issue (sk_xxx, hashed) + list + revoke endpoints"
    description: |
      Create services/api/src/modules/api-keys/ with:
        - api-key.service.ts:
            issue(projectId, name): generates `sk_` + 32 base62 chars; SHA-256 keyHash;
              stores row; returns { id, plaintext, last4, name, createdAt }. Plaintext returned ONCE.
            revoke(id): sets status='revoked', revokedAt=now(). Idempotent.
            listForProject(projectId): returns rows sans plaintext.
            resolveByPlaintext(plaintext): SHA-256 lookup. Used by ApiKeyGuard (task-04).
        - api-key.controller.ts mounted at /api/projects/:projectId/api-keys; JWT-guarded
          (default APP_GUARD); enforces project ownership via the existing pattern from feature 02
          (resolve project belongs to req.user.founderId before mutation; 404 if not).
            POST issues, GET lists, DELETE /:id revokes.
        - DTOs: IssueApiKeyDto { name: string, min 1, max 64 } via class-validator.
        - api-keys.module.ts exports ApiKeyService for IngestModule consumption.
        - crypto/api-key-generator.ts: randomBytes(24) → base62 alphabet, prefixed `sk_`.
        - crypto/api-key-hash.ts: createHash('sha256').update(plaintext).digest('hex').
      Register ApiKeysModule in app.module.ts.
    files:
      - services/api/src/modules/api-keys/api-keys.module.ts
      - services/api/src/modules/api-keys/api-key.controller.ts
      - services/api/src/modules/api-keys/api-key.service.ts
      - services/api/src/modules/api-keys/dto/issue-api-key.dto.ts
      - services/api/src/modules/api-keys/crypto/api-key-generator.ts
      - services/api/src/modules/api-keys/crypto/api-key-hash.ts
      - services/api/src/modules/api-keys/api-key.service.spec.ts
      - services/api/src/modules/api-keys/api-keys.e2e-spec.ts
      - services/api/src/app.module.ts
    depends_on: [task-01-prisma-schema-and-migration]
    verification: |
      - check-types + lint clean for new files
      - POST /api/projects/:projectId/api-keys 201 + envelope { data: { plaintext, last4, ... } }
      - DELETE /api/projects/:projectId/api-keys/:id 204; subsequent ingest with revoked key rejected (covered in task-04 e2e)
      - cross-founder access returns 404 (no leak)
    test_spec: |
      - api-key.service.spec.ts (unit, Jest): issue produces sk_-prefixed 35-char key; key_hash = sha256(plaintext); last_4 = plaintext.slice(-4); revoke is idempotent; resolveByPlaintext returns active row only
      - api-keys.e2e-spec.ts (Jest + supertest, in-memory PrismaService mock from feature 02): 401 without JWT; 404 if project belongs to different founder; 201 + plaintext on success; DELETE 204
    constraints:
      - "Plaintext returned ONCE on issuance — never persisted, never log redactable"
      - "Project ownership scoped via founderId (no cross-founder leak)"

  - id: task-03-redis-rate-limit-and-idempotency-primitives
    title: "Shared Redis primitives: RedisModule + RateLimit + Idempotency"
    description: |
      Build the two reusable Redis-backed primitives. The QueuesModule already parses REDIS_URL —
      reuse that helper. Use `ioredis` (already in deps) directly via a new RedisModule that
      exports a singleton client.
        - common/redis/redis.module.ts: provides ioredis client built from cfg.get('REDIS_URL').
          @Global. Exports REDIS_CLIENT injection token.
        - common/redis/redis.tokens.ts: export const REDIS_CLIENT = Symbol('REDIS_CLIENT').
        - common/rate-limit/rate-limit.service.ts:
          consume(projectId): INCR `ratelimit:project:{projectId}:minute:{Math.floor(Date.now()/60000)}`,
          EXPIRE 70s on first write. Returns { allowed: count <= 1000, count, remaining, resetAt }.
          LIMIT_PER_MINUTE = 1000 (constant).
        - common/rate-limit/rate-limit.guard.ts (CanActivate): reads req.project (set by
          ApiKeyGuard in task-04). On !allowed: throws HttpException(429, { code:'rate_limited' }).
          Sets X-RateLimit-Remaining/Limit/Reset response headers.
        - common/idempotency/idempotency.service.ts:
          tryClaim(projectId, dedupeHash): SETNX `idempotency:project:{projectId}:{dedupeHash}` EX 300.
          Returns true if newly claimed, false if duplicate.
        - common/idempotency/dedupe-hash.ts: hashEvent(externalUserId, eventName, occurredAtIso)
          → sha256 hex of `${externalUserId}|${eventName}|${occurredAtIso}`. occurredAtIso must be
          the canonicalized UTC ISO from task-04 normalization.
        - rate-limit.module.ts + idempotency.module.ts exports.
      Both services injectable. Both unit-testable against ioredis-mock OR a tiny RedisExecutor port.
    files:
      - services/api/src/common/redis/redis.module.ts
      - services/api/src/common/redis/redis.tokens.ts
      - services/api/src/common/rate-limit/rate-limit.service.ts
      - services/api/src/common/rate-limit/rate-limit.guard.ts
      - services/api/src/common/rate-limit/rate-limit.module.ts
      - services/api/src/common/rate-limit/rate-limit.service.spec.ts
      - services/api/src/common/idempotency/idempotency.service.ts
      - services/api/src/common/idempotency/idempotency.module.ts
      - services/api/src/common/idempotency/dedupe-hash.ts
      - services/api/src/common/idempotency/idempotency.service.spec.ts
      - services/api/src/app.module.ts
    depends_on: []
    verification: |
      - check-types + lint clean
      - rate-limit unit test: 1st call allowed, 1001st denied; key includes epoch minute
      - idempotency unit test: first claim true, second false; deterministic hash
    test_spec: |
      - rate-limit.service.spec.ts (unit): use ioredis-mock; verify INCR semantics, EXPIRE only on first write per minute, LIMIT_PER_MINUTE constant honored
      - idempotency.service.spec.ts (unit): SETNX semantics, dedupeHash determinism

  - id: task-04-ingest-controller-with-guard-and-bullmq-enqueue
    title: "IngestModule: ApiKeyGuard + /v1/* controllers + BullMQ enqueue"
    description: |
      Create the public ingest surface.
        - main.ts: change `app.setGlobalPrefix('api')` to:
            `app.setGlobalPrefix('api', { exclude: [{ path: 'v1/(.*)', method: RequestMethod.ALL }] })`
          So /v1/* routes bypass the global prefix (per ASSUMPTION-1 below).
        - common/zod/zod-validation.pipe.ts: tiny pipe wrapping Zod schemas; throws
          BadRequestException with the standard error envelope on failure.
        - modules/ingest/guards/api-key.guard.ts:
          Extracts Bearer token; calls ApiKeyService.resolveByPlaintext; loads Project; if
          status != 'active' OR project.status != 'active' → throw 401/403 in standard envelope.
          On success: attach req.project = project, req.apiKey = apiKey. Decorated @Public() so
          the global JwtAuthGuard skips.
        - modules/ingest/ingest.controller.ts at /v1:
          POST /v1/users  (TrackedUserUpsertDto via ZodValidationPipe)
          POST /v1/events (EventCreateDto)
          POST /v1/events/batch (BatchEventCreateDto, max 100)
          All three: @Public() + @UseGuards(ApiKeyGuard, RateLimitGuard); @HttpCode(202).
          Return { data: { accepted: true } }.
        - modules/ingest/ingest.service.ts:
          normalizeOccurredAt(raw?): Luxon DateTime. fromISO with zone:'utc' if provided, else
          DateTime.utc(). Returns canonical UTC ISO.
          enqueueUserUpsert(projectId, dto): adds 'user.upsert' job to ingest queue.
          enqueueEvent(projectId, ip, dto): builds occurredAtIso, computes dedupeHash, calls
          IdempotencyService.tryClaim; if claimed → adds 'event.create' job; if duplicate → no-op.
          enqueueBatch: loops with per-event idempotency check.
        - modules/ingest/ingest.module.ts: imports ApiKeysModule, RateLimitModule, IdempotencyModule.
        - Register IngestModule in app.module.ts.

      Order on every /v1/* request (per ASSUMPTION-4):
        ApiKeyGuard → RateLimitGuard → IdempotencyService.tryClaim (in handler) → enqueue
    files:
      - services/api/src/common/zod/zod-validation.pipe.ts
      - services/api/src/modules/ingest/ingest.module.ts
      - services/api/src/modules/ingest/ingest.controller.ts
      - services/api/src/modules/ingest/ingest.service.ts
      - services/api/src/modules/ingest/guards/api-key.guard.ts
      - services/api/src/modules/ingest/ingest.service.spec.ts
      - services/api/src/modules/ingest/ingest-v1.e2e-spec.ts
      - services/api/src/main.ts
      - services/api/src/app.module.ts
    depends_on:
      - task-01-prisma-schema-and-migration
      - task-02-api-key-module-issuance-revocation
      - task-03-redis-rate-limit-and-idempotency-primitives
    verification: |
      - check-types + lint clean
      - /v1/* paths reachable without /api prefix; /api/health still 200
      - 401 without Bearer; 401 with revoked key; 403 if project paused_*
      - 202 + envelope on valid request; one BullMQ job enqueued
      - 1001st request in same minute → 429 + rate_limited error envelope
      - duplicate event within 5 min → 202 but no second job
      - batch with 101 events → 400 (Zod max(100))
    test_spec: |
      - ingest.service.spec.ts (unit, Jest): normalizeOccurredAt with/without raw input; enqueue methods call queue.add with expected payloads (BullMQ queue mocked via getQueueToken override)
      - ingest-v1.e2e-spec.ts (Jest + supertest): all scenarios above; reuse the in-memory PrismaService + ioredis-mock pattern; verify /v1 prefix exclusion

  - id: task-05-ingest-worker-and-geoip
    title: "BullMQ Processor + GeoIP service: persist users/events, lazy timezone resolution"
    description: |
      Build the worker that drains the ingest queue and the GeoIP helper.

        - common/geoip/geoip.service.ts:
          resolveTimezone(ip): native fetch
          `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=timezone,status`
          with AbortController 1.5s timeout. On status==='success' → return timezone. On any
          failure → return null. NEVER throws.
          In-process LRU cache (lru-cache package): key=ip, TTL 1h, max 1000.
          Skip resolution + return null for private/loopback IPs (10/8, 172.16/12, 192.168/16, 127/8, ::1).
        - common/geoip/private-ip.ts: helper isPrivateIp(ip).
        - common/geoip/geoip.module.ts: provides GeoIpService.

        - modules/ingest/ingest.processor.ts (@Processor(QueueName.Ingest)):
          @Process('user.upsert'): upsert tracked_users by (projectId, externalUserId);
            on create: traits = dto.traits ?? {}, email, timezone if dto provided (do NOT call
            GeoIP here — only on first event).
            on update: deep-merge traits via spread; patch email/timezone only if dto provided.
          @Process('event.create'): find-or-create TrackedUser; if newly created OR has no
            timezone AND payload.ip is public → call GeoIpService; persist returned tz (or null).
            Insert Event row with occurredAt from payload.occurredAtIso (Luxon parse), name,
            properties, projectId, trackedUserId. Bump TrackedUser.lastEventAt = max.
            Wrap user-create + event-insert in prisma.$transaction.
          Worker config: concurrency 10; default BullMQ retry (3 attempts, exponential backoff 1s).
          Failed jobs auto-retained.

        - Add `lru-cache` ^11 to services/api/package.json deps.

      Important: the worker MUST NEVER fail an event due to GeoIP. Wrap the GeoIP call in
      try/catch inside the processor as defense-in-depth on top of GeoIpService's fail-open.
    files:
      - services/api/src/common/geoip/geoip.service.ts
      - services/api/src/common/geoip/geoip.module.ts
      - services/api/src/common/geoip/private-ip.ts
      - services/api/src/common/geoip/geoip.service.spec.ts
      - services/api/src/modules/ingest/ingest.processor.ts
      - services/api/src/modules/ingest/ingest.processor.spec.ts
      - services/api/src/modules/ingest/ingest.module.ts
      - services/api/package.json
    depends_on:
      - task-04-ingest-controller-with-guard-and-bullmq-enqueue
    verification: |
      - check-types + lint clean
      - GeoIpService unit: success/timeout/non-200/status='fail'/private-IP/cache-hit all behave per spec
      - processor unit: user.upsert creates row with defaults; merges traits; same external_user_id under different projects creates separate rows
      - processor event.create: appends event, bumps last_event_at; first event triggers GeoIP (mocked)
      - processor event.create when GeoIP throws: event still persists, timezone null
    test_spec: |
      - geoip.service.spec.ts (unit, Jest, fetch mocked): all 6 cases above
      - ingest.processor.spec.ts (unit, Jest, PrismaService + GeoIpService mocked): user.upsert + event.create scenarios; transaction wrapper

execution_order:
  - task-01-prisma-schema-and-migration
  - task-03-redis-rate-limit-and-idempotency-primitives
  - task-02-api-key-module-issuance-revocation
  - task-04-ingest-controller-with-guard-and-bullmq-enqueue
  - task-05-ingest-worker-and-geoip

risks:
  - "GeoIP free tier (ip-api.com) is 45 req/min/IP; LRU cache mitigates burst but high-volume client could exhaust quota. Worker fails open to UTC, so ingest is never blocked, but timezone may be missing for hot paths. Production should consider MaxMind GeoLite2 (offline DB) — flagged as follow-up."
  - "Trait jsonb deep-merge via spread is shallow. Nested trait keys (e.g. address.city) will be REPLACED, not merged. Spec says traits are flat — confirmed in TrackedUserUpsertDto.traits: Record<string, unknown> — but worth flagging if downstream features need nested traits."
  - "Idempotency keyed by Redis SETNX requires REDIS persistence. If Redis flushes (restart without AOF/RDB), 5-min dedupe window may briefly admit duplicates. Acceptable for an MVP; production should enable AOF."
  - "Token-bucket via INCR + EXPIRE has a 1-minute reset granularity (not sliding window). A burst at minute boundary can effectively allow 2000 req in 2 seconds. Acceptable per the spec ('1000 req/min'); if smoother enforcement needed, switch to sliding-window-counter algorithm."
  - "BullMQ Processor colocated with HTTP process. If event volume scales 10×, the worker will starve API requests. Splitting into a dedicated worker is straightforward (NestJS standalone application) but deferred."
  - "/v1/* routes bypass the global /api prefix (ASSUMPTION-1). If you decide to consolidate later under /api/v1/*, update CLIENT SDK docs simultaneously."

assumptions:
  - "ASSUMPTION-1 (REQUIRES DECISION): /v1/* routes bypass the global /api prefix via setGlobalPrefix('api', { exclude: [{path:'v1/(.*)', method: RequestMethod.ALL}] }). Final URLs: POST /v1/users, /v1/events, /v1/events/batch. Internal API-key CRUD remains under /api/projects/:projectId/api-keys. Override before approval if you'd rather use /api/v1/*."
  - "Trait storage: single jsonb column on tracked_users (NOT a separate traits table). Matches TrackedUserUpsertDto.traits shape; spread-merges on upsert."
  - "API key format: sk_<32 base62 chars>; SHA-256 keyHash + last_4 stored; plaintext returned ONCE."
  - "Order on /v1/* per request: ApiKeyGuard → RateLimitGuard → IdempotencyService.tryClaim → enqueue. Idempotent dupes count toward the 1000/min budget (Stripe semantics)."
  - "GeoIP via ip-api.com free endpoint with 1.5s timeout + LRU cache (TTL 1h, size 1000). Failure → UTC fallback. NEVER fails ingest. No new env var."
  - "Validation: Zod DTOs from @ai-revenue-manager/shared via a tiny ZodValidationPipe (NOT class-validator for ingest). Avoids duplicate schema definitions."
  - "Event.occurredAt: Luxon parse from body.timestamp (validated as ISO with offset by Zod), normalized to UTC ISO; if absent, DateTime.utc() at receive time. Event.receivedAt always now()."
  - "BullMQ Processor lives in IngestModule (single Nest process for now — same node serves HTTP and processes the ingest queue). Splitting deferred until ops needs it."

coverage:
  - requirement_id: SC-1
    text: "Per-project API keys can be issued/revoked; sk_xxx format; stored as hash, shown once on creation."
    covered_by: [task-01-prisma-schema-and-migration, task-02-api-key-module-issuance-revocation]
  - requirement_id: SC-2
    text: "POST /v1/users, /v1/events, /v1/events/batch accept Bearer sk_xxx, return 202, enqueue to BullMQ ingest."
    covered_by: [task-01-prisma-schema-and-migration, task-04-ingest-controller-with-guard-and-bullmq-enqueue]
  - requirement_id: SC-3
    text: "Idempotency: duplicate (user_id, event_name, timestamp) within 5 min returns 202 without re-enqueue."
    covered_by: [task-03-redis-rate-limit-and-idempotency-primitives, task-04-ingest-controller-with-guard-and-bullmq-enqueue]
  - requirement_id: SC-4
    text: "Rate limit 1000 req/min per project enforced via token bucket; 429 + standard error envelope."
    covered_by: [task-03-redis-rate-limit-and-idempotency-primitives, task-04-ingest-controller-with-guard-and-bullmq-enqueue]
  - requirement_id: SC-5
    text: "Ingest consumer upserts TrackedUser, writes Trait jsonb, appends Event; UTC TIMESTAMPTZ throughout."
    covered_by: [task-01-prisma-schema-and-migration, task-05-ingest-worker-and-geoip]
  - requirement_id: SC-6
    text: "GeoIP lookup (ip-api.com) resolves TrackedUser.timezone lazily on first event; UTC fallback; ingest never fails."
    covered_by: [task-05-ingest-worker-and-geoip]

lint_commands:
  - "pnpm -r --filter ./services/api lint"
  - "pnpm -r --filter ./apps/web lint"
  - "pnpm -r --filter ./packages/shared lint"
  - "turbo run check-types"

test_commands:
  - "turbo run test"

test_coverage_pct: 1.0
```
