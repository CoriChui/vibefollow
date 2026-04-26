# Release Requirements — 2026-04-24-foundations

**Title:** Foundations — end-to-end thin-slice MVP

**Goal:** Ship the full integration-surface + grounded-AI-draft + delegated-send pipeline end-to-end for one pilot project. By the end of this release a SaaS founder can: sign up, run the 8-step onboarding (with homepage auto-import), receive an API key, POST user events from their backend, see AI-grounded drafts appear in a queue with 3h deadlines, have drafts auto-send from their own SMTP with RFC 8058 unsubscribe compliance, and read replies + tone analysis in the dashboard. Stripe, deliverability auto-pause actions, and open/click tracking are explicitly deferred; the hallucination log is NOT deferred.

## Release-level success criteria

1. Pilot project completes full onboarding: 8-step wizard, homepage auto-import, KB seed, API-key issuance, test email, autopilot ON by default.
2. Client backend can POST `/v1/users` and `/v1/events` with Bearer API-key auth; 5-min idempotency and 1000 req/min rate limit enforced.
3. Hourly trigger-rule cron produces drafts grounded in the project's KB (pgvector + top-5 RAG) with structured LLM output (subject / body / reasoning / confidence / escalate).
4. Drafts appear in a queue UI with live 3h countdown; founder can approve / edit / postpone / skip; quiet hours (22:00–08:00 client TZ) and 20-drafts/hour throttle respected.
5. Drafts at deadline auto-send via the client's AES-256-encrypted SMTP with `List-Unsubscribe` + `List-Unsubscribe-Post` + footer unsubscribe; EmailSendLog persists prompt + retrievals + reasoning + confidence in the same DB transaction as the status flip.
6. Inbound replies (Postmark Inbound) are tone-classified; negative reply auto-pauses further sends to that user.
7. Dashboard exposes Queue, Users, Settings, Replies (full Analytics funnel deferred; a minimal rollup ships).
8. Monthly-usage metering table populated from day one (no Stripe wiring).
9. `docker-compose.yml` uses a pgvector-enabled Postgres image; Redis added; all env vars validated via Zod at boot.

## Resolved scope decisions (from research)

- **Stack** is fixed by `CLAUDE.md`: NestJS 11 + Prisma 6 + Postgres 16 + pgvector + BullMQ + Vite 6 + React 19 + passport-jwt + Google OAuth. The intake's Fastify/FastAPI/Clerk suggestions are ignored.
- **Email provider:** Postmark (inbound + outbound). The `EmailSender` port is provider-agnostic.
- **GeoIP:** ip-api.com with UTC fallback. Ingest never fails on GeoIP.
- **Queue:** BullMQ + Redis, three queues (`ingest`, `trigger-rules`, `drafts-deadline`).
- **Stripe:** NOT in this release. `MonthlyUsage` metering only.
- **Onboarding:** full 8-step wizard.
- **Autopilot warmup:** NOT shipped this release; autopilot ON per spec.

## Deferred (out of scope)

- Stripe Checkout / Webhooks / Customer Portal (REQ-090 → -092 partial; REQ-092 explicitly defers).
- Deliverability dashboard with bounce-warning / spam-auto-pause / open<20% recommendations (REQ-065, REQ-066). `Project` has the `paused_spam` state but no auto-pause cron runs; operators flip manually if needed.
- Open / click tracking (open-pixel + link-wrap).
- Production-host provisioning (DO droplet + Nginx + Let's Encrypt + GitLab Runner). Tracked as a parallel ops sub-track.
- Domain verification / SPF / DKIM tooling (v1.1).
- AI replying on the founder's behalf (v1.1).
- Team roles / multi-user projects.

## Features (10 total)

### 01 — shared-package-and-core-infra
- **Goal:** Foundation that every other feature depends on — `packages/shared` with Zod env, pgvector + Redis in docker-compose, Prisma baseline + pinned HNSW migration, NestJS 11 shell on 4730, BullMQ queues declared, Luxon date utilities, redacting logger.
- **Depends on:** none.
- **Closes:** REQ-022 (pgvector), REQ-100 (logger redaction), packaging gaps; CLAUDE.md:35-37 partial (deployment-host portion deferred).

### 02 — founder-auth
- **Goal:** Founder identity (email/password + Google OAuth + JWT) and minimum `Project` bootstrap. JWT guard protects `/api/*` except defined public paths.
- **Depends on:** 01.
- **Closes:** auth portion of REQ-080 prerequisites.

### 03 — api-key-and-ingest-api
- **Goal:** Per-project API keys + the entire client-backend integration surface (`/v1/users`, `/v1/events`, `/v1/events/batch`) with 5-min idempotency, 1000 req/min rate limit, async enqueue, ip-api GeoIP with UTC fallback. Owns ApiKey/TrackedUser/Trait/Event.
- **Depends on:** 01, 02.
- **Closes:** REQ-010, REQ-011, REQ-012, REQ-013, REQ-014, REQ-015, REQ-016, REQ-102 (data source).

### 04 — lifecycle-profile
- **Goal:** 7-stage lifecycle state machine, engagement scoring, configurable `KeyAction` per project, nightly at-risk sweeper.
- **Depends on:** 01, 03.
- **Closes:** REQ-030, REQ-031, REQ-032, REQ-033.

### 05 — knowledge-base
- **Goal:** URL/file/text ingest, 500–1000-token chunks, ada-002 embeddings, pgvector top-5 RAG, onboarding homepage + `/pricing` auto-import with strict-schema Claude extraction.
- **Depends on:** 01, 02.
- **Closes:** REQ-020, REQ-021, REQ-022, REQ-023.
- **Design note (added during feature-01 plan review, 2026-04-27):** retrieval is **hybrid + structured-facts**, not vector-only. Specifically:
  1. **`ProductFacts`** (structured record on `Project` / `KnowledgeSource`) — populated by the onboarding LLM extraction (`product_name`, `value_prop`, `tariffs[]`, `features[]`, positioning sentence). Injected **verbatim** into the system prompt with Anthropic prompt caching. This is the "LLM wiki" — covers ~80% of drafts at zero retrieval cost. Production research (2026) shows that for small per-tenant corpora (<20k tokens of high-signal facts), structured-fact injection outperforms vector retrieval and removes a class of hallucinations.
  2. **`KnowledgeChunk`** with **both** a pgvector `Unsupported("vector(1536)")` column **and** a Postgres `tsvector` column with a GIN index (BM25-equivalent for free). Used for the long-tail 20% — uploaded FAQs, blog posts, longer docs.
  3. **Hybrid retriever interface** — combines `ProductFacts` (always) + ranked hybrid (vector + FTS) with RRF fusion at query time. 2026 production benchmarks: 91% recall@10 (hybrid) vs 78% (vector-only) vs 65% (BM25-only).
  4. **Cross-encoder reranker** — **deferred** to a future release. Wire a `Reranker` port now (no-op pass-through implementation) so adding one later is a one-class swap. Add only if field-measured hallucination rate exceeds Claude's `confidence<0.7` escalation gate (REQ-046).
  5. **Skip GraphRAG** — corpus is too small (<10k chunks per project), reasoning is single-hop ("user + product facts + trigger rule → email"), graph build cost is 10–100× vector RAG with no payoff for this product shape.

### 06 — ai-engine
- **Goal:** Hourly trigger-rules cron (8 rules), 3 frequency presets, do-not-send gate (5 rules), Claude Messages API with prompt caching, Zod-validated structured output, content constraints, escalation tagger. Owns `Draft` (schema only).
- **Depends on:** 04, 05.
- **Closes:** REQ-040, REQ-041, REQ-042, REQ-043, REQ-044, REQ-045, REQ-046, REQ-047.

### 07 — draft-queue
- **Goal:** `Setting` defaults (autopilot ON / 3h / 22:00–08:00 / balanced), `drafts-deadline` minute cron, quiet-hours + per-user night gate, 20-drafts/hour engagement-priority throttle, 4 founder actions over 8 statuses, Queue UI with live countdown.
- **Depends on:** 06.
- **Closes:** REQ-050, REQ-051, REQ-052, REQ-053, REQ-054, REQ-055, REQ-102 (enforcement).

### 08 — email-sending-and-hallucination-log
- **Goal:** Per-project Nodemailer transport with AES-256-GCM SMTP creds, `List-Unsubscribe` + `List-Unsubscribe-Post` + footer, public `POST /api/unsubscribe/{token}`, `Suppression` gate, hard-bounce webhook → `Suppression`, **`EmailSendLog` written in the SAME DB transaction as the draft→sent flip** (CLAUDE.md:93 hard rule).
- **Depends on:** 07.
- **Closes:** REQ-060, REQ-061, REQ-062, REQ-063, REQ-064, REQ-067, REQ-101.

### 09 — reply-handling
- **Goal:** Postmark Inbound webhook (HMAC-verified), `Reply` + draft threading, Claude tone classification, per-user auto-pause on negative.
- **Depends on:** 08.
- **Closes:** REQ-070, REQ-071, REQ-072.

### 10 — onboarding-and-dashboard
- **Goal:** 8-step wizard, Queue/Users/Settings/Replies dashboard shells, minimal `MonthlyUsage` rollup from day one, unsubscribe page. **No Stripe.**
- **Depends on:** 02, 05, 07, 08, 09.
- **Closes:** REQ-080, REQ-081 (minimal), REQ-082 (minimal), REQ-091.

## Risks (carried from breakdown)

1. Deliverability dashboard / spam auto-pause is deferred. If pilot volume produces complaints, there is no in-app circuit breaker — operators flip `Project.status=paused_spam` manually.
2. Production host is not in scope. Without it, `.gitlab-ci.yml` placeholders deploy nowhere.
3. `VITE_API_URL` hardcoded to `https://api.example.com` in CI; resolve during host provisioning.
4. Open/click tracking deferred. `EmailSendLog.status` has the schema for it but no writes.
5. Autopilot-ON blast radius. No first-100-drafts manual-approval rail; revisit as a hotfix if hallucinations surface.
6. Prompt caching for Claude is an acceptance check on feature 06, not a separate feature; without it, LLM spend is 3–5× higher.
7. ip-api.com 45 req/min ceiling; UTC fallback is correct but produces a long UTC tail under spiky pilot traffic.
