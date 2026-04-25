# Release Research — 2026-04-24-foundations

**Generated:** 2026-04-24
**Research model:** opus (per `config.yaml agents.research`)
**Scope:** entire project + intake `foundations-v1` + external (pgvector, email providers)
**Confidence (overall):** HIGH on intake + codebase; MEDIUM on external architectural choices (email provider, queue library, GeoIP) — they depend on user preference more than correctness.

---

## 1. State of the codebase (baseline fact)

The repository is a **pristine monorepo scaffold with zero production source code**. All three workspace roots contain only `.gitkeep`:

- `apps/.gitkeep`
- `services/.gitkeep`
- `packages/.gitkeep`
- `scripts/.gitkeep`

What **does** exist is the infra / dev-loop shell:

- pnpm workspaces (`pnpm-workspace.yaml:1-4`), Turborepo config (`turbo.json:1-31`), TS base (`tsconfig.base.json:1-19`).
- Docker Compose with Postgres 16 + API service on port 4730 (`docker-compose.yml:1-48`).
- GitLab CI stages: install → validate → build → deploy (`.gitlab-ci.yml:1-167`).
- Husky + commitlint + Prettier + ESLint wired.
- `.env.example` already enumerates the full target env surface (JWT, Google OAuth, Stripe, Anthropic, OpenAI, AES key, Postmark/Resend/SES, inbound tokens).
- `justfile` presumes a `@ai-revenue-manager/api` package with Prisma migrate/seed/studio that does not yet exist.
- `CLAUDE.md` describes an architecture that is specified but not implemented.

**Consequence:** "Foundations" is literally foundational — this release must create every package and every module from zero. Nothing can be refactored or extended because nothing exists.

## 2. The target product (intake)

48 requirements extracted from `idea-summary.md` cover: event-ingest API, knowledge base + RAG, user profile/lifecycle, AI decision engine with trigger rules, draft queue + delegation timer, email sending + deliverability, reply handling, onboarding, dashboard, compliance, pricing.

**Positioning is the load-bearing decision (REQ-001):** the product is an "AI employee" (Revenue Manager), not a visual campaign builder. This drives UX (delegation, not configuration), default settings (autopilot ON, 3h deadline), and feature exclusions (no sequence builder, no segments UI, no A/B tests).

**Key quantified constraints:**

- Event ingest idempotent over 5-min window on `(user_id, event, timestamp)` — REQ-013.
- Rate limit 1000 req/min/project — REQ-014.
- Global throttle 20 drafts/hour/project, prioritise by engagement score — REQ-055.
- Autopilot default ON, deadline default 3h configurable to `{1,2,3,4,8,24}h` — REQ-051, REQ-052.
- Quiet hours default 22:00–08:00 in client TZ — REQ-053.
- KB chunks 500–1000 tokens, ada-002 (1536-dim), pgvector, top-5 RAG — REQ-022, REQ-023.
- LLM body ≤150 words, subject ≤50 chars — REQ-044.
- Deliverability auto-pause at spam-complaint >0.1%, warning at bounce >5% — REQ-065.
- AES-256 at rest for SMTP creds; masked in UI; never logged — REQ-061, REQ-100.
- RFC 8058 + CAN-SPAM compliance on every send — REQ-062.
- Full hallucination log (prompt + retrievals + reasoning + confidence) on every sent email — REQ-101.

## 3. Spec-vs-reality drift and open decisions

Three concrete mismatches between what CLAUDE.md declares and what the intake/infra says:

1. **Stack split:** CLAUDE.md mandates NestJS + Prisma 6 + TypeScript. The intake spec (`content.md:452-464`) recommends Node/Fastify-or-Python/FastAPI + BullMQ + Clerk + Vercel/Railway. The CLAUDE.md choice is authoritative (it is the project's governance doc), but it means the spec's job-queue layer (BullMQ) and auth layer (Clerk) need NestJS-native equivalents (BullMQ works in NestJS via `@nestjs/bullmq`; auth is passport-jwt + Google OAuth per CLAUDE.md, not Clerk).
2. **Postgres image:** `docker-compose.yml:3` pins `postgres:16` without pgvector. The architecture requires pgvector (KB embeddings). Must change to `pgvector/pgvector:pg16` or enable extension via init SQL — the vanilla image has no `vector.so` available.
3. **Production host:** CLAUDE.md says "to be configured, follow the reference project pattern" — so droplet / Nginx / Let's Encrypt / GitLab Runner all have to be provisioned. The GitLab CI `deploy-api` / `deploy-web` jobs reference `/opt/ai-revenue-manager` and `https://api.example.com` as placeholders — these will fail on first deploy.

## 4. External research (pgvector, email provider)

- **Prisma + pgvector:** Prisma 6 has no native HNSW support. Approach: declare vector columns as `Unsupported("vector(1536)")` in `schema.prisma`, create HNSW indexes via raw SQL in a migration (`CREATE INDEX ... USING hnsw (embedding vector_cosine_ops) WITH (m=16, ef_construction=64)`). HNSW builds incrementally — no training step needed — which is the right fit for a KB that grows as clients add content. HNSW index creation must be hand-maintained in every migration that recreates the table; Prisma's shadow DB has known issues dropping it.
- **Email provider choice (REQ-070):** the single decision that most affects deliverability + reply handling.
  - **Postmark:** single webhook with parsed inbound body + attachments; 45-day retention; best deliverability reputation; message-stream separation; ~$15/10k emails. Best fit for the spec's hard constraint (reply-copy webhook + full content for tone analysis).
  - **Resend:** cheaper (~$0.40/1k); inbound webhooks send metadata only — requires a second API call per reply to get the body. 7-day retention. Sits on SES under the hood.
  - **SES:** cheapest (~$0.10/1k); inbound requires S3 + SNS + Lambda MIME parsing. Highest operational complexity.
  - **Recommendation:** Postmark for MVP (fastest path to spec-compliant reply-tone analysis + best deliverability for low-volume warm-up) with provider-agnostic interface so SES can replace it at scale.

## 5. Viable "foundations" MVP shape (release-goal hint)

The release goal field is empty; based on what *foundations* must plausibly include to unblock everything downstream and be independently valuable, scope this release to the **integration-surface + grounded-AI-draft + delegated-send pipeline** — the minimum slice that lets a pilot client:

1. Sign up + onboard (8-step wizard, homepage auto-import, API key).
2. POST events to `/v1/users` and `/v1/events`.
3. See drafts appear in a queue with 3h deadlines, grounded on their KB.
4. Watch drafts auto-send via their own SMTP at deadline with unsubscribe compliance.
5. Get replies forwarded + see tone analysis in dashboard.

**Deferrable** (still MVP-spec but lower risk to defer): auto-pricing/Stripe (REQ-092 explicitly defers), deliverability alerting thresholds (REQ-065 can ship as logged-but-non-actionable first), open/click tracking pixel + link-wrap (REQ-066 partial).

**Hard-to-defer:** anything in the first five bullets — removing any one breaks the "founder delegates" promise.

---

## Relevant files

- `/Users/konstantintsoy/Desktop/web/ai-followups/CLAUDE.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/idea-summary.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/CLAUDE.receptionist.reference.md`
- `/Users/konstantintsoy/Desktop/web/ai-followups/package.json`
- `/Users/konstantintsoy/Desktop/web/ai-followups/pnpm-workspace.yaml`
- `/Users/konstantintsoy/Desktop/web/ai-followups/turbo.json`
- `/Users/konstantintsoy/Desktop/web/ai-followups/tsconfig.base.json`
- `/Users/konstantintsoy/Desktop/web/ai-followups/docker-compose.yml`
- `/Users/konstantintsoy/Desktop/web/ai-followups/.env.example`
- `/Users/konstantintsoy/Desktop/web/ai-followups/justfile`
- `/Users/konstantintsoy/Desktop/web/ai-followups/.gitlab-ci.yml`
- `/Users/konstantintsoy/Desktop/web/ai-followups/.gitignore`
- `/Users/konstantintsoy/Desktop/web/ai-followups/apps/.gitkeep`
- `/Users/konstantintsoy/Desktop/web/ai-followups/services/.gitkeep`
- `/Users/konstantintsoy/Desktop/web/ai-followups/packages/.gitkeep`
- `workspace/releases/2026-04-24-foundations/intake/foundations-v1/manifest.yaml`
- `workspace/releases/2026-04-24-foundations/intake/foundations-v1/summary.yaml`
- `workspace/releases/2026-04-24-foundations/intake/foundations-v1/idea-summary/content.md`
- `workspace/releases/2026-04-24-foundations/intake/foundations-v1/idea-summary/requirements.yaml`

## Patterns (observed in the codebase / reference)

- **Monorepo layout:** `services/api` (NestJS), `apps/web` (Vite+React), `packages/shared` (types+Zod+env) — declared in `CLAUDE.md:27-32`, enforced by `pnpm-workspace.yaml:1-4`.
- **Env-var discipline:** every new var must land in both `packages/shared/src/schemas/env.ts` (Zod) AND `.env.example`. `.env.example:1-46` already prefigures the full surface.
- **Reference project** (`CLAUDE.receptionist.reference.md`) provides the *deployment pattern*: DO droplet + `docker compose --profile production` + Nginx + Let's Encrypt + self-hosted GitLab Runner + git-pull-then-recreate. *Pattern only*, not authoritative code.
- **Prisma schema** is the single source of truth. DB naming snake_case via `@@map`/`@map`; code uses camelCase (`CLAUDE.md:66-75`).
- **Response envelope** `{data, meta:{pagination:{total,offset,limit}}}`; error envelope `{errors:[{code,message,field?}]}` (`CLAUDE.md:70-72`). All IDs UUID v4. All timestamps TIMESTAMPTZ UTC.
- **Timezone:** Luxon only; never `new Date(string)` for scheduled sends. Storage UTC; render in client TZ. Tests run `TZ=UTC` (`CLAUDE.md:76-82`).
- **Turborepo DAG:** `build` has `dependsOn:[^build]` (topological); `dev` is persistent+uncached; `test` depends on `build` (`turbo.json:6-29`). Shared builds before api/web.
- **Husky** enforces `commit-msg` (commitlint), `pre-commit` (lint-staged), `pre-push` (checks). Conventional Commits enforced.
- **GitLab CI pattern:** `install` caches `node_modules.tar`; parallel `validate` (lint/typecheck/commitlint/env-validation/test-api/test-web); build+deploy only on main. Postgres-as-service for `test-api` (`.gitlab-ci.yml:69-96`).
- **Dev JWT ritual** baked into `CLAUDE.md:95-113`: docker psql to find user ID, then `node -e JwtService sign`. Replicate the pattern for API-key issuance later.

## Concerns (prioritised)

1. **Spec/stack drift (HIGH)** — `idea-summary.md` specifies Node/Fastify OR Python/FastAPI + BullMQ + Clerk + Vercel/Railway; `CLAUDE.md` mandates NestJS 11 + passport-jwt + Docker/Nginx/DO. Feature-breakdown must ignore spec tech suggestions and defer to CLAUDE.md.
2. **pgvector gap in docker-compose (HIGH)** — vanilla `postgres:16` does NOT ship pgvector. First migration will fail on `CREATE EXTENSION vector`. Must change image to `pgvector/pgvector:pg16` before any KB feature is built.
3. **Hallucination-log transactionality (HIGH)** — write inside the same DB transaction as the draft→sent status flip, not async; a crash between the two creates a sent email with no audit record.
4. **RFC 8058 one-click unsubscribe (HIGH)** — must be POST, not GET redirect; CAN-SPAM violation risk ($50k/email per REQ-062).
5. **Idempotency window (MEDIUM)** — pick Postgres UNIQUE-on-hash OR Redis SETNX EX=300; don't mix.
6. **20 drafts/hour with engagement-score priority (MEDIUM)** — naive token-bucket doesn't satisfy REQ-055; need a scheduler that picks top-N by score per tick.
7. **Autopilot-ON blast radius (MEDIUM)** — consider a first-100-drafts manual-approval warmup rail (not in spec; prudent for v0).
8. **GeoIP source (MEDIUM)** — pick MaxMind GeoLite2 / ip-api.com / ipapi.co; fall back to UTC on failure; never fail event ingest on GeoIP.
9. **Claude prompt-caching (MEDIUM)** — without it, LLM spend is 3-5x higher; structure system prompt + project KB facts as the stable prefix.
10. **SDK name (LOW)** — `@ournurture/node` is mentioned but product name is unfinalised; use an internal placeholder and defer SDK publication.
11. **CI placeholder URLs (LOW)** — `.gitlab-ci.yml` points at `https://api.example.com`; first deploy will produce a broken web artifact.

## Suggestions

- **Release-goal recommendation:** *"Ship the integration-surface + grounded-AI-draft + delegated-send pipeline end-to-end for one pilot project — no billing, no deliverability alerts, no open-tracking yet, but with hallucination log, one-click unsubscribe, SMTP encryption, and replies + tone analysis."*
- **Feature breakdown (11-ish, dependency-ordered):** (1) shared-package + env-validation · (2) core-infra (pgvector image, Redis, Prisma baseline) · (3) project-auth (founder signup, Google OAuth, JWT) · (4) api-key + ingest-api · (5) lifecycle-profile (user+event schema, state machine, key actions) · (6) knowledge-base (URL/file/text, chunking, ada-002, pgvector, RAG) · (7) ai-engine (trigger rules cron, Claude draft, structured output, escalation) · (8) draft-queue (deadline cron, quiet hours, throttle, UI) · (9) email-sending (SMTP encryption, send, unsubscribe, suppression, hallucination log) · (10) reply-handling (Postmark inbound, tone classifier, auto-pause) · (11) onboarding + dashboard (8-step wizard, Queue/Users/Settings/Replies shells).
- **Lock email provider to Postmark** for MVP (inbound + outbound); keep send interface provider-agnostic.
- **Do NOT build Stripe** in this release (REQ-092). Build monthly-usage metering only.
- **Timeline hint:** the spec's "1-week build plan" is *task-ordering*, not a schedule. Realistic solo pace is 2–4 weeks.
- **Wire Claude API calls through the `claude-api` skill pattern** — prompt caching is a material cost lever.
- **Production-host provisioning** as a parallel sub-track; unblocks first real deploy but not local dev.
