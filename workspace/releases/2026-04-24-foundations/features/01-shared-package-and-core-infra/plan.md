# Plan — feature 01-shared-package-and-core-infra

**Generated:** 2026-04-27
**Plan model:** opus (per `config.yaml agents.plan`)
**Lint commands:** `pnpm lint`, `pnpm check-types`, `pnpm format:check`
**Test commands:** `pnpm test`
**Test coverage:** 1.0 (every task has a `test_spec`)

## Dependency graph

```
Level 0: [bootstrap-shared-package]
Level 1: [scaffold-api-shell, docker-compose-and-prisma-baseline, scaffold-web-shell]   (parallel)
Level 2: [bullmq-queues-wiring]
```

## Execution order

1. `bootstrap-shared-package`
2. `scaffold-api-shell`
3. `docker-compose-and-prisma-baseline`
4. `bullmq-queues-wiring`
5. `scaffold-web-shell`

---

```yaml
# plan output
tasks:
  - id: bootstrap-shared-package
    title: "Bootstrap packages/shared (Zod env, domain enums, ingest DTOs, Luxon utils, generate:env)"
    description: |
      Create the workspace foundation that every other package depends on. This is a single
      cohesive package — splitting it would force artificial dependencies between sibling tasks.

      Files to create:
      - packages/shared/package.json (name: @ai-revenue-manager/shared, exports: ".", peerDeps: zod, luxon)
      - packages/shared/tsconfig.json (extends ../../tsconfig.base.json; outDir dist; declaration true)
      - packages/shared/src/index.ts (barrel re-export of schemas, types, dates)
      - packages/shared/src/schemas/env.ts (Zod schema MIRRORING .env.example exactly: NODE_ENV,
        PORT, DATABASE_URL, REDIS_URL, JWT_SECRET, GOOGLE_OAUTH_CLIENT_ID/SECRET, STRIPE_SECRET_KEY/
        WEBHOOK_SECRET, ANTHROPIC_API_KEY, OPENAI_API_KEY, ENCRYPTION_KEY (32-byte hex), POSTMARK_*
        / RESEND_* / SES_* (all optional, mutually-exclusive validated via .superRefine), INBOUND_
        WEBHOOK_TOKEN, GEOIP_PROVIDER (optional, default "ip-api"), VITE_API_URL). Export
        `parseEnv(raw): Env` that throws a formatted multi-error on failure.
      - packages/shared/src/types/lifecycle.ts (LifecycleStage enum: signed_up | onboarding |
        activated | converted | at_risk | churned | unsubscribed)
      - packages/shared/src/types/draft.ts (DraftStatus enum: pending | approved | edited |
        auto_sent | postponed | skipped | escalated | expired; FrequencyPreset: lite | balanced |
        aggressive)
      - packages/shared/src/types/suppression.ts (SuppressionStatus enum: hard_bounce | unsubscribe
        | complaint | manual)
      - packages/shared/src/types/ingest.ts (Zod schemas + inferred TS types for
        TrackedUserUpsertDto, EventCreateDto, BatchEventCreateDto)
      - packages/shared/src/dates/index.ts (Luxon wrapper: parseInZone(iso, zone), nowUtc(),
        toClientZone(dt, zone), addHours(dt, n), within(quietStart, quietEnd, dt, zone) — NEVER
        accepts a raw `string` to a Date constructor)
      - packages/shared/src/dates/index.test.ts (table-driven tests for parseInZone, addHours
        across DST boundaries, within() with quiet-hour windows; runs under TZ=UTC)
      - packages/shared/src/schemas/env.test.ts (success path + 5 failure paths: missing
        DATABASE_URL, malformed REDIS_URL, ENCRYPTION_KEY wrong length, JWT_SECRET shorter than
        32 chars, NODE_ENV invalid)
      - packages/shared/jest.config.cjs (preset ts-jest; testEnvironment node; sets process.env.TZ=
        'UTC' in globalSetup)
      - scripts/generate-env-example.ts (imports the Zod schema, walks shape, emits .env.example
        sorted alphabetically with shape-derived comments; verifies idempotency vs current
        .env.example so CI catches drift)
      - packages/shared/CLAUDE.md (one-pager: how to add a new env var)

      Add packages/shared/dist to .gitignore if not already covered.
    files:
      - packages/shared/package.json
      - packages/shared/tsconfig.json
      - packages/shared/jest.config.cjs
      - packages/shared/src/index.ts
      - packages/shared/src/schemas/env.ts
      - packages/shared/src/schemas/env.test.ts
      - packages/shared/src/types/lifecycle.ts
      - packages/shared/src/types/draft.ts
      - packages/shared/src/types/suppression.ts
      - packages/shared/src/types/ingest.ts
      - packages/shared/src/dates/index.ts
      - packages/shared/src/dates/index.test.ts
      - packages/shared/CLAUDE.md
      - scripts/generate-env-example.ts
    depends_on: []
    verification: |
      - `pnpm -F @ai-revenue-manager/shared build` succeeds and emits dist/ with .d.ts files.
      - `pnpm -F @ai-revenue-manager/shared test` green; jest reports TZ=UTC.
      - `pnpm generate:env` produces an .env.example byte-identical to the committed file
        (drift-detector mode); a deliberate temporary diff causes the script to exit non-zero.
      - parseEnv() rejects each of the 5 representative failure inputs with a multi-error message
        that names the offending field.
      - `pnpm lint`, `pnpm check-types`, `pnpm format:check`, `pnpm test` pass for touched files.
    test_spec: |
      - packages/shared/src/schemas/env.test.ts:
          * happy path with the full env example loads and parses
          * each of {DATABASE_URL missing, REDIS_URL malformed, ENCRYPTION_KEY wrong length,
            JWT_SECRET <32 chars, NODE_ENV invalid} produces a Zod issue naming that field
      - packages/shared/src/dates/index.test.ts:
          * parseInZone interprets a naive ISO string in the supplied zone, NOT local
          * addHours respects DST forward/back transitions in America/Los_Angeles
          * within() returns true/false correctly across midnight-spanning quiet windows
          * the entire suite runs with process.env.TZ === 'UTC'
    intake_ref: "REQ-100, derived from CLAUDE.md:91 + turbo.json:8"
    constraints:
      - "Luxon only; never new Date(string) for scheduled send times."
      - "All amounts / timestamps stored in UTC (TIMESTAMPTZ). Render in client timezone in UI."
      - "Credentials, tokens, and per-user PII must never appear in logs."

  - id: scaffold-api-shell
    title: "Scaffold services/api: NestJS 11 shell, /api prefix, envelopes, redacting logger"
    description: |
      Create the NestJS application skeleton on port 4730 that boots the shared env schema and
      establishes the response/error contract every future module will reuse.

      Files to create:
      - services/api/package.json (NestJS 11, @nestjs/{common,core,platform-express,config,jwt,
        passport,bullmq}, passport, passport-jwt, pino, nestjs-pino, class-validator,
        class-transformer; deps on @ai-revenue-manager/shared via workspace:*)
      - services/api/tsconfig.json + tsconfig.build.json
      - services/api/nest-cli.json
      - services/api/src/main.ts (bootstrap: validate env via shared parseEnv at boot — throw
        before NestFactory.create if invalid; setGlobalPrefix('api'); useGlobalPipes(new
        ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
        useGlobalInterceptors(EnvelopeInterceptor); useGlobalFilters(HttpErrorFilter); listen(env.
        PORT))
      - services/api/src/app.module.ts (ConfigModule.forRoot with validate: parseEnv, isGlobal
        true; LoggerModule from nestjs-pino with redact paths; HealthModule)
      - services/api/src/common/envelope.interceptor.ts (wraps controller return as { data, meta }
        — meta.pagination optional)
      - services/api/src/common/http-error.filter.ts (catches HttpException + ZodError + generic;
        maps to { errors: [{ code, message, field? }] }; preserves status)
      - services/api/src/common/logger.config.ts (pino redact: paths covering Authorization,
        cookie, password, smtp_password, *.api_key, *.secret, *.token, req.headers.authorization,
        req.body.password, traits.email, recipient_email; censor: '[REDACTED]')
      - services/api/src/common/luxon.provider.ts (DI token DATE_TIME exposing Luxon DateTime; lets
        tests stub `now()`)
      - services/api/src/health/health.controller.ts (GET /api/health → { data: { status: 'ok',
        version, uptime_s } })
      - services/api/src/health/health.controller.spec.ts
      - services/api/src/main.e2e-spec.ts (boot the app with a known-good env; assert
        GET /api/health returns 200 with envelope shape; boot with bad env → throws synchronously)
      - services/api/src/common/envelope.interceptor.spec.ts (pagination + non-pagination cases)
      - services/api/src/common/http-error.filter.spec.ts (ZodError, HttpException, unknown error
        all mapped correctly)
      - services/api/src/common/logger.config.spec.ts (asserts a synthetic log line containing a
        password / API key / Authorization header has those values redacted)
      - services/api/jest.config.cjs (preset ts-jest; rootDir src; setupFiles set TZ=UTC;
        moduleNameMapper for @ai-revenue-manager/shared)
      - services/api/CLAUDE.md (module conventions placeholder)
    files:
      - services/api/package.json
      - services/api/tsconfig.json
      - services/api/tsconfig.build.json
      - services/api/nest-cli.json
      - services/api/jest.config.cjs
      - services/api/src/main.ts
      - services/api/src/app.module.ts
      - services/api/src/common/envelope.interceptor.ts
      - services/api/src/common/envelope.interceptor.spec.ts
      - services/api/src/common/http-error.filter.ts
      - services/api/src/common/http-error.filter.spec.ts
      - services/api/src/common/logger.config.ts
      - services/api/src/common/logger.config.spec.ts
      - services/api/src/common/luxon.provider.ts
      - services/api/src/health/health.controller.ts
      - services/api/src/health/health.controller.spec.ts
      - services/api/src/main.e2e-spec.ts
      - services/api/CLAUDE.md
    depends_on:
      - bootstrap-shared-package
    verification: |
      - `pnpm -F @ai-revenue-manager/api build` and `pnpm -F @ai-revenue-manager/api test` pass.
      - Booting with a malformed .env exits before listen() with a multi-error message naming the
        offending fields (verified via e2e test).
      - `curl http://localhost:4730/api/health` returns 200 and JSON shape `{ data: { status:
        "ok", ... } }`.
      - Throwing a ZodError or HttpException inside a handler is rendered as `{ errors: [...] }`.
      - Logger redaction test confirms Authorization / api_key / smtp_password values appear as
        '[REDACTED]' in captured log output.
      - `pnpm lint`, `pnpm check-types`, `pnpm format:check`, `pnpm test` pass for touched files.
    test_spec: |
      - services/api/src/main.e2e-spec.ts: boot/healthy + boot/bad-env → throws; envelope shape
        on /api/health.
      - services/api/src/common/envelope.interceptor.spec.ts: with-pagination and without; arrays
        and single objects both wrap correctly.
      - services/api/src/common/http-error.filter.spec.ts: ZodError → 400 with `errors[].field`;
        HttpException preserves status; unknown Error → 500 with code 'internal_error'.
      - services/api/src/common/logger.config.spec.ts: synthetic log records redact at minimum
        Authorization headers, password, smtp_password, api_key, *.token, recipient_email.
      - services/api/src/health/health.controller.spec.ts: returns plain object that the
        interceptor will wrap.
      - All suites set process.env.TZ='UTC' in jest setupFiles.
    intake_ref: "REQ-100; CLAUDE.md:70-72 (envelopes), CLAUDE.md:91 (redaction), CLAUDE.md:82 (TZ=UTC)"
    constraints:
      - "Credentials, tokens, and per-user PII must never appear in logs."
      - "All timestamps rendered in client timezone in the dashboard (storage remains UTC)."

  - id: docker-compose-and-prisma-baseline
    title: "Upgrade docker-compose to pgvector + Redis; create Prisma baseline migrations"
    description: |
      Two cohesive changes that ship together because the Prisma migration cannot succeed
      without the pgvector image. No domain models — only datasource, generator, the
      vector-extension migration, and a pinned HNSW-template migration documenting the pattern
      future features (knowledge_chunks) must follow.

      docker-compose.yml edits:
      - Change postgres image from `postgres:16` → `pgvector/pgvector:pg16`. Keep volume name,
        env, healthcheck (psql -d). Healthcheck still works (image is a superset).
      - Add `redis:7-alpine` service: ports 6379 (dev only), volume `redis_data:/data`,
        healthcheck `redis-cli ping`, on the same network as postgres+api.
      - Add `redis_data` to top-level volumes.
      - Inject DATABASE_URL/REDIS_URL into the api service env.

      Prisma baseline:
      - services/api/prisma/schema.prisma (datasource db postgresql url=env("DATABASE_URL"); generator
        client provider="prisma-client-js" previewFeatures=["postgresqlExtensions"]; declares
        extensions=[vector] so Prisma knows about it; NO models in this feature)
      - services/api/prisma/migrations/0001_init/migration.sql (single statement: `CREATE EXTENSION
        IF NOT EXISTS vector;`)
      - services/api/prisma/migrations/0002_hnsw_index_template/migration.sql (header-comment
        documenting the convention: this file is hand-pinned and MUST NOT be deleted by
        `prisma migrate dev` resets; contains a guarded no-op
        `DO $$ BEGIN /* HNSW template — first real index lands when knowledge_chunks ships in
         feature 05 */ END $$;` so the migration is idempotent today)
      - services/api/prisma/migration_lock.toml (pins provider postgresql)
      - services/api/prisma/README.md (≤30 lines: "raw SQL HNSW indexes live in dedicated
        migrations; do NOT use `prisma migrate dev` without `--create-only` when adding HNSW;
        Unsupported(\"vector(1536)\") is the column type contract")
      - services/api/prisma/seed.ts (no-op stub that future features extend)
      - services/api/src/database/prisma.module.ts + prisma.service.ts (NestJS module exposing
        PrismaClient with onModuleInit/onModuleDestroy lifecycle; logs SQL only at debug level
        with redaction)
      - services/api/src/database/prisma.service.spec.ts (unit test mocks $connect/$disconnect)
      - integration test services/api/test/prisma.int-spec.ts (skipped unless DATABASE_URL points
        at a docker-compose postgres; verifies `SELECT extname FROM pg_extension WHERE extname=
        'vector'` returns 1 after migration). The CI lane (.gitlab-ci.yml) already runs Postgres
        as a service — switch its image to `pgvector/pgvector:pg16` so this works there too.
      - Update .gitlab-ci.yml validate-api job to use `pgvector/pgvector:pg16` as the postgres
        service image.

      Wire `pnpm --filter @ai-revenue-manager/api db:migrate` and `db:generate` scripts.
    files:
      - docker-compose.yml
      - services/api/prisma/schema.prisma
      - services/api/prisma/migration_lock.toml
      - services/api/prisma/migrations/0001_init/migration.sql
      - services/api/prisma/migrations/0002_hnsw_index_template/migration.sql
      - services/api/prisma/README.md
      - services/api/prisma/seed.ts
      - services/api/src/database/prisma.module.ts
      - services/api/src/database/prisma.service.ts
      - services/api/src/database/prisma.service.spec.ts
      - services/api/test/prisma.int-spec.ts
      - services/api/package.json
      - .gitlab-ci.yml
    depends_on:
      - bootstrap-shared-package
    verification: |
      - `docker compose up -d postgres redis` starts cleanly; `docker compose exec postgres psql -U
        ai_revenue_manager -d ai_revenue_manager_db -c '\dx'` shows pgvector available.
      - `pnpm --filter @ai-revenue-manager/api db:migrate` applies migrations 0001 and 0002;
        `SELECT extname FROM pg_extension WHERE extname='vector'` returns 1 row.
      - Re-running `prisma migrate dev` does NOT delete migration 0002 (pinned-file convention
        documented in prisma/README.md is honoured).
      - GitLab CI `validate-api` job uses `pgvector/pgvector:pg16` as the Postgres service; CI
        log shows `CREATE EXTENSION` succeeded.
      - `pnpm lint`, `pnpm check-types`, `pnpm format:check`, `pnpm test` (unit) pass.
    test_spec: |
      - services/api/src/database/prisma.service.spec.ts: $connect / $disconnect lifecycle hooks
        called; service is injectable.
      - services/api/test/prisma.int-spec.ts (integration; gated by DATABASE_URL):
          * after migrate, pg_extension contains 'vector'
          * a transaction with `SET LOCAL search_path TO public` and a `vector(1536)` column
            create+drop succeeds
      - Tests run with TZ=UTC.
    intake_ref: "REQ-022 + derived 'docker postgres image must support pgvector'"
    constraints:
      - "All amounts / timestamps stored in UTC (TIMESTAMPTZ). Render in client timezone in UI."

  - id: bullmq-queues-wiring
    title: "Wire BullMQ via @nestjs/bullmq with three queues backed by Redis"
    description: |
      Declare the three queues every async pipeline will use later (ingest, trigger-rules,
      drafts-deadline). No producers, no consumers, no domain logic — just registration and a
      smoke test that proves Redis connectivity and queue resolution.

      Files to create:
      - services/api/src/queues/queues.module.ts (BullModule.forRootAsync — config from
        ConfigService.get('REDIS_URL'); BullModule.registerQueue with names from QueueName enum)
      - services/api/src/queues/queue-names.ts (export enum QueueName { Ingest = 'ingest',
        TriggerRules = 'trigger-rules', DraftsDeadline = 'drafts-deadline' })
      - services/api/src/queues/queues.health.ts (NestJS provider: pings each queue's underlying
        IORedis client, returns { name, ready: bool, lag_ms? } per queue)
      - services/api/src/queues/queues.module.spec.ts (unit: BullModule.registerQueue called for
        each enum member exactly once; queue tokens are injectable)
      - services/api/src/queues/queues.health.int-spec.ts (integration; gated by REDIS_URL): boots
        the module against the docker-compose Redis, pings each queue, asserts ready=true.
      - Wire QueuesModule into AppModule.

      Do not add producers/consumers — they ship in features 03 (ingest), 06 (trigger-rules),
      07 (drafts-deadline). Note this in src/queues/CLAUDE.md (≤20 lines).
    files:
      - services/api/src/queues/queues.module.ts
      - services/api/src/queues/queue-names.ts
      - services/api/src/queues/queues.health.ts
      - services/api/src/queues/queues.module.spec.ts
      - services/api/src/queues/queues.health.int-spec.ts
      - services/api/src/queues/CLAUDE.md
      - services/api/src/app.module.ts
    depends_on:
      - scaffold-api-shell
      - docker-compose-and-prisma-baseline
    verification: |
      - `pnpm -F @ai-revenue-manager/api test` passes the unit spec — all three queues are
        registered and injectable via BullModule.
      - With `docker compose up -d redis`, the integration spec connects, lists each queue, and
        all three report ready=true.
      - `pnpm lint`, `pnpm check-types`, `pnpm format:check`, `pnpm test` pass for touched files.
    test_spec: |
      - services/api/src/queues/queues.module.spec.ts:
          * BullModule.registerQueue called with names ingest, trigger-rules, drafts-deadline
            (no extras, no missing)
          * each Queue is resolvable from the test module
      - services/api/src/queues/queues.health.int-spec.ts (gated by REDIS_URL):
          * ping all three queues → ready=true
          * stopping Redis → ready=false on next ping (does not throw)
      - Tests run with TZ=UTC.
    intake_ref: "Resolved question: BullMQ + Redis (3 queues: ingest, trigger-rules, drafts-deadline)"
    constraints:
      - "Credentials, tokens, and per-user PII must never appear in logs."

  - id: scaffold-web-shell
    title: "Scaffold apps/web: Vite 6 + React 19 + Router 7 + Tailwind + shadcn base + date-utils"
    description: |
      Minimum frontend so the topological build succeeds and the shared env schema is consumed
      from the browser/dev server. Full dashboard ships in feature 10.

      Files to create:
      - apps/web/package.json (vite ^6, react ^19, react-dom ^19, react-router ^7, tailwindcss
        ^3, @ai-revenue-manager/shared workspace:*; devDeps vitest, @testing-library/react,
        @testing-library/jest-dom, jsdom, @vitejs/plugin-react)
      - apps/web/vite.config.ts (react plugin; server.port 4731; load env via shared parseEnv at
        config-load time using import.meta.env mode; throws on invalid)
      - apps/web/tsconfig.json + tsconfig.node.json (extends root base; jsx react-jsx)
      - apps/web/index.html
      - apps/web/src/main.tsx (validates VITE_* env via shared schema once at boot — throws and
        renders a fail-closed error overlay if invalid)
      - apps/web/src/app.tsx (RouterProvider with a single root route rendering a placeholder
        "AI Revenue Manager — dashboard ships in feature 10")
      - apps/web/src/lib/date-utils.ts (Luxon wrapper re-exporting parseInZone / toClientZone /
        formatInClientZone with explicit ESLint-disable comment forbidding `new Date(string)`)
      - apps/web/src/lib/date-utils.test.ts (vitest; runs with TZ=UTC)
      - apps/web/src/styles/globals.css (Tailwind base/components/utilities)
      - apps/web/tailwind.config.ts (content globs; shadcn-compatible color tokens via CSS vars)
      - apps/web/postcss.config.cjs
      - apps/web/components.json (shadcn config; do NOT install components yet — registry only)
      - apps/web/vitest.config.ts (testEnvironment jsdom; setupFiles set process.env.TZ='UTC';
        @testing-library/jest-dom)
      - apps/web/src/main.test.tsx (renders the root route; asserts placeholder text)
      - apps/web/src/lib/env.ts (re-exports parseEnv result for the browser; type-only)
      - apps/web/CLAUDE.md (placeholder; expanded in feature 10)
    files:
      - apps/web/package.json
      - apps/web/vite.config.ts
      - apps/web/vitest.config.ts
      - apps/web/tsconfig.json
      - apps/web/tsconfig.node.json
      - apps/web/index.html
      - apps/web/src/main.tsx
      - apps/web/src/app.tsx
      - apps/web/src/main.test.tsx
      - apps/web/src/lib/date-utils.ts
      - apps/web/src/lib/date-utils.test.ts
      - apps/web/src/lib/env.ts
      - apps/web/src/styles/globals.css
      - apps/web/tailwind.config.ts
      - apps/web/postcss.config.cjs
      - apps/web/components.json
      - apps/web/CLAUDE.md
    depends_on:
      - bootstrap-shared-package
    verification: |
      - `pnpm -F @ai-revenue-manager/web build` produces dist/ without type errors.
      - `pnpm -F @ai-revenue-manager/web dev` starts on port 4731; root route renders the
        placeholder.
      - Booting with a missing required VITE_* env var throws at startup (verified via test).
      - `pnpm -F @ai-revenue-manager/web test` (vitest) is green; suite confirms TZ=UTC.
      - `pnpm lint`, `pnpm check-types`, `pnpm format:check`, `pnpm test` pass for touched files.
      - Topological `pnpm turbo build` from repo root succeeds (shared → api + web).
    test_spec: |
      - apps/web/src/lib/date-utils.test.ts: parseInZone, toClientZone, formatInClientZone behave
        consistently across DST transitions; suite confirms process.env.TZ === 'UTC'.
      - apps/web/src/main.test.tsx: render <App />; assert placeholder text present; assert that
        invalid env (mocked import.meta.env) throws synchronously.
    intake_ref: "Derived from CLAUDE.md:27-32 + turbo.json:8 (web must build); REQ-100"
    constraints:
      - "Luxon only; never new Date(string) for scheduled send times."
      - "All timestamps rendered in client timezone in the dashboard (storage remains UTC)."

execution_order:
  - bootstrap-shared-package
  - scaffold-api-shell
  - docker-compose-and-prisma-baseline
  - bullmq-queues-wiring
  - scaffold-web-shell

risks:
  - "Apple Silicon Docker via Rosetta: pgvector/pgvector:pg16 publishes arm64 — should work, but if `docker compose up` reports manifest-mismatch, fallback is `platform: linux/amd64` on the postgres service. Do not add this preemptively."
  - "Prisma 6 + postgresqlExtensions preview feature is required to declare `extensions = [vector]` in the generator. If the chosen Prisma 6 patch version drops or renames this preview flag, the schema may need adjustment — verify with `prisma --version` and `prisma format` during task 3."
  - "Pinned HNSW-template migration is a forward-looking convention: the template migration in this feature is a guarded no-op, so the convention is documented but not exercised end-to-end until feature 05 adds knowledge_chunks. Surface this clearly in services/api/prisma/README.md so feature 05's owner does not accidentally re-create the index inline."
  - "Husky pre-push runs `pnpm turbo lint && pnpm turbo check-types && pnpm turbo test`. Task 1 must succeed before tasks 2/3/5 can even commit, since they all import @ai-revenue-manager/shared."
  - "GitLab CI service-image change is in the same task as docker-compose change for cohesion, but only the CI lane has Postgres-as-service syntax. If the service-image override fails on the runner, fall back to a script-level docker run."

assumptions:
  - "The release goal explicitly approved 'Foundations' as infra-only with no domain models — so no User/Project/Draft Prisma models ship in this feature, only the vector extension and the HNSW pattern. Feature 03 will add the first real model."
  - "ConfigModule.validate is the chosen integration point for shared parseEnv (rather than a separate boot-script) — it lets NestJS surface validation errors via its standard logger and matches the @nestjs/config 11.x pattern."
  - "@nestjs/bullmq is preferred over the older @nestjs/bull because it tracks BullMQ ^5 with stable APIs."
  - "The shared package uses workspace:* + tsc-emitted dist for consumption (not a publishable artefact); apps consume via tsconfig path mapping in dev and via the built dist in production builds."
  - "Pino + nestjs-pino is the logger choice (matches CLAUDE.md ergonomics and supports first-class redaction). If the team prefers Nest's built-in logger, the redact contract still applies but implementation moves to a custom LoggerService."
  - "The `pgvector/pgvector:pg16` image preserves the same env vars / volumes / healthcheck as `postgres:16`, so the only required docker-compose change is the image tag plus the new redis service."
  - "`scripts/generate-env-example.ts` runs in 'verify' mode in CI (compare-only) and 'write' mode locally."

coverage:
  - requirement_id: "derived from CLAUDE.md:91 + turbo.json:8"
    text: "packages/shared must exist before api and web build (env Zod schema, shared types, ingest DTOs, lifecycle/draft enums, Luxon utils, generate:env script)."
    covered_by: [bootstrap-shared-package]
  - requirement_id: "REQ-100"
    text: "Credentials, tokens, and per-user PII never in logs (logger redaction)."
    covered_by: [scaffold-api-shell]
  - requirement_id: "CLAUDE.md:70-72"
    text: "Standard `{ data, meta }` success envelope and `{ errors: [{ code, message, field? }] }` error envelope; /api global prefix; ValidationPipe; port 4730."
    covered_by: [scaffold-api-shell]
  - requirement_id: "CLAUDE.md:81-82"
    text: "Tests run with TZ=UTC; storage UTC TIMESTAMPTZ; Luxon for date math."
    covered_by: [bootstrap-shared-package, scaffold-api-shell, scaffold-web-shell]
  - requirement_id: "REQ-022, derived 'pgvector image'"
    text: "docker-compose Postgres image supports pgvector; first migration runs CREATE EXTENSION IF NOT EXISTS vector; HNSW pattern documented and pinned."
    covered_by: [docker-compose-and-prisma-baseline]
  - requirement_id: "Resolved: BullMQ + Redis"
    text: "Three declared queues — ingest, trigger-rules, drafts-deadline — backed by Redis 7; smoke test verifies registration."
    covered_by: [docker-compose-and-prisma-baseline, bullmq-queues-wiring]
  - requirement_id: "CLAUDE.md:27-32"
    text: "Vite + React + Router + Tailwind + shadcn base; consumes shared env schema; date-utils Luxon wrapper; root route renders placeholder."
    covered_by: [scaffold-web-shell]
  - requirement_id: "Business rule: Luxon only"
    text: "Luxon-only date utilities in shared and apps/web/src/lib/date-utils.ts."
    covered_by: [bootstrap-shared-package, scaffold-web-shell]

lint_commands: ["pnpm lint", "pnpm check-types", "pnpm format:check"]
test_commands: ["pnpm test"]

test_coverage_pct: 1.0
```
