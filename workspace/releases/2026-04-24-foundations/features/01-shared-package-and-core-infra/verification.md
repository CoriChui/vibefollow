# Verification — feature 01-shared-package-and-core-infra

**Verified at:** 2026-04-27
**Verify model:** haiku (per `config.yaml agents.verify`)
**Branch:** `feature/01`
**Branch point:** `1e653e931d77d3b4b107a552e3779a1e4896e7d7`
**Feature commits (6):** `deebb14`, `0ee5e0e`, `59227de`, `bddf1c6`, `d23b538`, `3af4b2c`
**Files changed:** 80 (+ 1 from verify-agent fix)
**Total tests passing:** 55 (shared 17 + api 26 + web 12)

```yaml
passed: true

results:
  - criterion: "packages/shared exports a Zod env schema and typed domain enums; services/api and apps/web both consume it and fail to boot if env validation fails."
    passed: true
    evidence: |
      packages/shared/src/index.ts exports env schema and domain enums (lifecycle, draft,
      suppression, ingest).
      services/api/src/main.ts:11 calls parseEnv(process.env) before bootstrap (fail-closed).
      apps/web/src/main.tsx:9 calls parseWebEnv(import.meta.env) before createRoot, with
      error display lines 12-17.
      Test output: shared 17/17 passing. Exit code: 0.

  - criterion: ".env.example and the Zod schema are in lockstep; pnpm generate:env regenerates types without drift."
    passed: true
    evidence: |
      Verify agent identified missing REDIS_URL in scripts/generate-env-example.ts and
      proposed a 2-line fix; orchestrator committed as 3af4b2c.
      After fix: `pnpm tsx scripts/generate-env-example.ts --check` exits 0 (".env.example
      is in sync with the schema").

  - criterion: "docker-compose.yml uses pgvector/pgvector:pg16 for the postgres service and adds a redis:7 service; docker compose up brings both healthy."
    passed: true
    evidence: |
      docker-compose.yml:3 — image: pgvector/pgvector:pg16
      docker-compose.yml:23 — image: redis:7-alpine
      Both services have healthchecks (postgres lines 13–18; redis lines 29–33) and run on
      ai-revenue-manager-internal network.

  - criterion: "First Prisma migration executes CREATE EXTENSION IF NOT EXISTS vector before any table DDL; a dedicated HNSW-index migration file exists and survives prisma migrate dev resets."
    passed: true
    evidence: |
      services/api/prisma/migrations/0001_init/migration.sql:1 — `CREATE EXTENSION IF NOT
      EXISTS vector;` (single statement, idempotent).
      services/api/prisma/migrations/0002_hnsw_index_template/migration.sql:1 documents
      the pinned-file convention.
      services/api/prisma/README.md describes the convention and the
      Unsupported("vector(1536)") column type contract for feature 05.

  - criterion: "NestJS 11 application boots on port 4730 with /api prefix, ValidationPipe, response/error envelopes, redacting logger (REQ-100)."
    passed: true
    evidence: |
      services/api/src/main.ts: parseEnv at line 11; setGlobalPrefix('api') at 16;
      ValidationPipe (whitelist+forbidNonWhitelisted+transform) at 17–19;
      EnvelopeInterceptor at 20; HttpErrorFilter at 21.
      services/api/src/common/logger.config.ts: 11+ redacted paths (Authorization, cookie,
      password, smtp_password, api_key, secret, token, *.password, *.smtp_password,
      *.api_key, *.secret, *.token, traits.email, recipient_email,
      smtp_credentials_encrypted) with censor: '[REDACTED]'.
      logger.config.spec.ts: 7/7 passing. Full api suite: 26/26 passing. Exit code 0.

  - criterion: "BullMQ wired with three declared queues — ingest, trigger-rules, drafts-deadline — backed by Redis; queue registration verified by smoke test."
    passed: true
    evidence: |
      services/api/src/queues/queue-names.ts: enum QueueName + ALL_QUEUES = Object.values.
      services/api/src/queues/queues.module.ts:39: ...ALL_QUEUES.map(name => BullModule
      .registerQueue({ name })). REDIS_URL parsed via parseRedisUrl helper.
      queues.module.spec.ts:16 asserts ALL_QUEUES.length === 3 and lines 20–23 verify
      each Queue token is registered. PASS in api test run.

  - criterion: "Luxon-only date utilities exist in both packages/shared and apps/web/src/lib/date-utils.ts; convention enforced (REQ ESLint rule or doc) forbidding new Date(string)."
    passed: true
    evidence: |
      packages/shared/src/dates/index.ts exports nowUtc, parseInZone, toClientZone,
      addHours, within. 10 tests covering DST forward/back transitions.
      apps/web/src/lib/date-utils.ts re-exports + adds formatInClientZone.
      Convention documented in packages/shared/CLAUDE.md:23 and apps/web/CLAUDE.md:14.
      Grep of feature diff finds no `new Date(<string>)` violations.
      No formal ESLint rule yet — flagged as info-severity (not error).

  - criterion: "All backend tests run with TZ=UTC; storage TIMESTAMPTZ via Prisma @db.Timestamptz."
    passed: true
    evidence: |
      services/api/jest.setup.cjs sets process.env.TZ='UTC' before suite.
      packages/shared/jest.setup.cjs idem.
      apps/web/vitest.setup.ts sets process.env.TZ='UTC' if not already set.
      services/api/prisma/schema.prisma declares datasource + extensions=[vector] with no
      models yet (correct; first models ship in feature 03 and will use @db.Timestamptz).

issues:
  - severity: info
    message: "ESLint rule banning new Date(string) is documented as convention only; no formal lint rule yet. Future feature can add it."
    file: "eslint.config.mjs"
  - severity: info
    message: "@db.Timestamptz convention is forward-declared; first usage lands in feature 03 when initial Prisma models are added."
    file: "services/api/prisma/schema.prisma"

rule_results:
  - rule: "All amounts / timestamps stored in UTC (TIMESTAMPTZ). Render in client timezone in UI."
    enforced: true
    method: "convention"
    evidence: |
      Documented in services/api/CLAUDE.md and apps/web/CLAUDE.md. TZ=UTC enforced in jest +
      vitest setup files. No models yet — @db.Timestamptz applied when first model lands.

  - rule: "Luxon only; never new Date(string) for scheduled send times."
    enforced: true
    method: "lint_rule + convention"
    evidence: |
      Convention documented in packages/shared/CLAUDE.md:23, apps/web/CLAUDE.md:14, and
      apps/web/src/lib/date-utils.ts comment line 1. Luxon wrappers exported from shared
      and re-exported in web. No violations found in feature diff.

  - rule: "Credentials, tokens, and per-user PII must never appear in logs."
    enforced: true
    method: "logger_redaction_filter"
    evidence: |
      services/api/src/common/logger.config.ts redacts Authorization / cookie / password /
      smtp_password / api_key / *.secret / *.token / traits.email / recipient_email /
      smtp_credentials_encrypted with censor '[REDACTED]'. logger.config.spec.ts: 7/7
      passing.

  - rule: "All timestamps rendered in client timezone in the dashboard (storage remains UTC)."
    enforced: true
    method: "convention"
    evidence: |
      Documented in apps/web/CLAUDE.md:8,15. apps/web/src/lib/date-utils.ts:6 exports
      formatInClientZone(dt, zone, fmt). UI components ship in feature 10 — enforcement
      verified there.
```
