# Vibefollow Public Demo — Lead-Magnet Tool Design

**Date:** 2026-06-17
**Status:** Design — approved verbally, pending written review
**Branch:** `feat/public-demo`
**Source brief:** Claude artifact "VibeFollow Interactive Demo — Technical Specification" + founder direction (must *sell*: custom events, predicted send-day, predicted open/CTA %; standalone tool; ad-driven; email captured upfront).

## Goal

A standalone, public, no-login web tool that converts a cold prospect (arriving from a paid ad) into a captured lead and a "wow" moment in under two minutes: they enter their email + product URL, we analyze the product, show the lifecycle **events** we'd react to, and produce a streamed, personalized follow-up email — annotated with **when** it would send and its **estimated** open/CTA performance — ending in a single "Run this on your real users" sign-up CTA.

## Positioning vs. the source artifact

The artifact specified value-before-email (first email free, no signup). The founder overrides this: **email is captured upfront** as the price of entry — the demo *is* the lead magnet, driven by ads. Every entrant becomes a lead (email + domain). This is intentional and is the one deliberate divergence from the artifact.

## Non-goals (v1)

- No real integrations, no user accounts, no dashboards, no multi-step sequences, no A/B testing, no in-demo editing of the generated email.
- No persisted Project / KnowledgeBase / TrackedUser. The demo is **ephemeral** — product context lives in-memory per request (with a short per-domain cache).
- No reuse of the heavy onboarding extraction pipeline (vision/voice/KB seeding). The demo has its own lightweight extraction.
- No reverse-DNS / company enrichment of the lead beyond email + domain + UTM.

## Architecture

```
try.vibefollow.com  (separate subdomain → edge-routes to the demo page)
  └─ apps/web : standalone /demo route, minimal chrome (no auth shell)
       │  email + URL → start ; pick/edit events ; stream email ; insight panel ; CTA
       ▼  (public, unauthenticated API — @Public())
services/api : DemoModule
  ├─ DemoController        POST /api/demo/start        (save lead, analyze, return events)
  │                        POST /api/demo/generate     (SSE: stream email + reasoning + insights)
  ├─ DemoExtractionService  homepage fetch (reuse homepage fetcher) → Haiku product context → inferred events
  ├─ DemoGenerationService  ephemeral context + chosen event → reuse ai-engine generation → email
  ├─ DemoMetricsService     benchmark-by-trigger + heuristic on the generated subject/copy → open%/CTA% (estimate)
  ├─ DemoTimingService      chosen event/trigger → typical send-day (from trigger timing config)
  └─ DemoLeadService        persist DemoLead + DemoRun
        │
   PostgreSQL : demo_leads, demo_runs   (new tables; NOT tied to Project)
   Rate limiting : reuse common/rate-limit (per-IP) + global daily LLM-spend cap
```

The demo page is a route in `apps/web` with its own minimal layout (outside the authenticated dashboard shell). Serving it at `try.vibefollow.com` is an edge/DNS routing step (Cloudflare/nginx → the SPA, which renders the demo route); the subdomain itself is a deploy concern, not application logic.

All API endpoints are `@Public()` (bypass the global JWT guard), guarded instead by the rate limiter.

## Flow & components

### 1. Entry gate — `POST /api/demo/start`
- Body: `{ email, productUrl, utm? }`. Validate email shape + that `productUrl` is an absolute http(s) URL.
- `DemoLeadService.createLead(...)` → persist a `DemoLead` row (email, normalized domain, utm/referrer, created_at) and return a short-lived signed `demoSessionId` (HMAC token, ~30 min) used to tie subsequent `/generate` calls to the lead without a cookie/account.
- `DemoExtractionService.analyze(productUrl)`:
  - Fetch the homepage (reuse `homepage-pricing.fetcher`'s fetch core; same timeout/size guards).
  - One Haiku call → structured product context: `{ productName, oneLiner, audience, keyActions[] }`.
  - Infer 4–6 candidate **lifecycle events** as `{ key, label, triggerRule }` (e.g. `signed_up`→welcome, `created_first_<X>`→activation_nudge, `invited_teammate`, `went_quiet`→at_risk_winback, `trial_ending`→trial_expiring). Each maps to one of the canonical `TriggerRule`s.
  - **Per-domain cache** (in-memory, TTL ~15 min) keyed by normalized domain so regenerate / repeat visits are instant and consistent.
  - **Fallback:** on fetch failure, return `needsDescription: true`; the UI then collects a one-line product description and we run the same Haiku step on that text instead of the page.
- Response: `{ demoSessionId, productContext, events[] }` (or `{ needsDescription: true }`).

### 2. Customize (frontend)
- Render the inferred events as **editable chips**: prospect can rename, remove, add their own, and pick the active moment. Default-select the highest-impact moment (activation_nudge or at_risk_winback). No server call — selection is passed to `/generate`.

### 3. Generate — `POST /api/demo/generate` (SSE)
- Body: `{ demoSessionId, event: { key, label, triggerRule }, productContext }` (context echoed from start to keep the endpoint stateless; validated + size-capped).
- Verify `demoSessionId` (HMAC, not expired) → resolves the lead id (for run attribution + rate-limit scoping).
- `DemoGenerationService.generate(...)`: produce `{ subject, bodyHtml, bodyText, reasoning, ctaLabel }` from the ephemeral product context + the chosen moment. **Mirror the onboarding-starter generation approach** (a direct, context-only Claude call that already produces an example email from product/brand context for a lifecycle moment — `component-data-generator` / `starter-email.service`), **not** the per-user `draft-orchestrator` (which is DB-bound on Project/TrackedUser/retrieval and unusable without persisted rows). Reuse the shared pieces that are context-only (prompt structure, the `pickGroundTruthCtaUrl` policy → CTA href = the product's domain root). Stream tokens over SSE (reuse `chat.sse-events` framing) for perceived speed.
- On completion, also emit:
  - `DemoTimingService.sendDayFor(triggerRule)` → e.g. "would send on day 3 after the event".
  - `DemoMetricsService.estimate({ triggerRule, subject, bodyText })` → `{ openRatePct, ctaRatePct, basis }` where `basis` names the benchmark + the heuristic factors applied (so the UI can show "estimated" + a one-line why).
- Persist a `DemoRun` (lead_id, triggerRule, subject, bodyText, openRatePct, ctaRatePct, reasoning, created_at).

### 4. Insight panel + regenerate + CTA (frontend)
- Below the inbox-style email: send-day, estimated open % and CTA % (clearly labeled *estimated*, with the one-line basis), and the agent's reasoning.
- "Show another angle" re-calls `/generate` (same session, no re-entry); switching the active event chip re-calls too.
- Single primary CTA: "Run this on your real users →" → the real sign-up.

## `DemoMetricsService` — estimate methodology

Pure, deterministic, testable. `estimate({ triggerRule, subject, bodyText })`:
1. **Base** = published lifecycle benchmark for the trigger family (welcome ≈ high open; winback ≈ lower; etc.) — a small constant table `{ openBase, ctaBase }` per trigger family, with a cited source comment.
2. **Heuristic adjustments** (bounded, transparent): subject length in the sweet spot (+), personalization token present (+), urgency/scarcity words (small ±), spam-trigger words (−), single clear CTA (+), body length sane (±). Each factor is a small delta; clamp the result to realistic ranges (open 15–70 %, CTA 0.5–8 %).
3. Return `{ openRatePct, ctaRatePct, basis }`. Deterministic for a given input (so the same email always shows the same numbers; different generations → different numbers — reinforcing the tool).
**Honesty:** numbers are surfaced as "estimated, based on {trigger} benchmarks adjusted for this email" — never presented as measured.

## `DemoTimingService` — send-day

Maps a `triggerRule` to its typical fire offset, sourced from the same timing semantics the live trigger engine uses (e.g. onboarding_stall ≈ day 3 of inactivity, trial_expiring ≈ 48 h before end, at_risk_winback ≈ after N days quiet). A small constant map with a comment tying each to the live rule; rendered as human copy ("sends ~3 days after they go quiet").

## Data model (new tables, NOT linked to Project)

```prisma
model DemoLead {
  id         String   @id @default(uuid()) @db.Uuid
  email      String   @db.Citext
  domain     String                              // normalized from productUrl
  utm        Json?    @db.JsonB
  createdAt  DateTime @default(now()) @map("created_at") @db.Timestamptz
  runs       DemoRun[]
  @@index([createdAt])
  @@index([domain])
  @@map("demo_leads")
}

model DemoRun {
  id           String   @id @default(uuid()) @db.Uuid
  leadId       String   @map("lead_id") @db.Uuid
  lead         DemoLead @relation(fields: [leadId], references: [id], onDelete: Cascade)
  triggerRule  String   @map("trigger_rule")
  subject      String
  bodyText     String
  openRatePct  Int      @map("open_rate_pct")
  ctaRatePct   Float    @map("cta_rate_pct")
  reasoning    String
  createdAt    DateTime @default(now()) @map("created_at") @db.Timestamptz
  @@index([leadId])
  @@map("demo_runs")
}
```
(No FK to Project/TrackedUser — the demo is its own island. Migration adds both tables.)

## Abuse / cost controls

- **Per-IP rate limit** on `/demo/start` and `/demo/generate` (reuse `common/rate-limit` guard) — e.g. N starts/hour/IP, M generations/hour/IP.
- **Global daily LLM-spend cap** for the demo: a counter (Redis) incremented per generation; when exceeded, `/generate` returns a friendly "demo at capacity, try later" and the founder is alerted. Protects against an ad/bot spend spike.
- **Email gate** is the first filter (a bot must submit an email to reach an LLM call).
- New env vars (added to the Zod schema + `.env.example`): `DEMO_PUBLIC_URL_BASE` (for the subdomain/links), `DEMO_DAILY_LLM_CAP_USD`, `DEMO_SESSION_HMAC_SECRET`. Reuse the existing Anthropic config.

## Error handling

- Homepage fetch fails → `{ needsDescription: true }` → one-line-description fallback (never a dead end).
- Haiku/generation failure → friendly retry message; lead is already saved so the prospect isn't lost.
- Rate-limited / over-cap → explicit, non-scary message + the sign-up CTA still shown.
- Invalid/expired `demoSessionId` → 401 with a "start over" prompt.

## Testing

- **Pure units:** `DemoMetricsService.estimate` (benchmark base + each heuristic factor + clamping + determinism); `DemoTimingService.sendDayFor` (every trigger family); event inference mapping (context → events → triggerRules).
- **Integration:** `/demo/start` persists a DemoLead + returns events (mock the fetcher + Haiku); fetch-failure → needsDescription; `/demo/generate` SSE happy path persists a DemoRun + emits timing/metrics; rate-limit + over-cap paths; HMAC session verify.
- **Web:** the demo page flow (gate → events → streamed email → insight panel → CTA), the editable-event chips, the fallback description path, mobile layout smoke.
- All API tests run `TZ=UTC`.

## Open follow-ups (not v1)

- Configurable CTA target (vs. always domain root).
- "Email me this + more angles" secondary capture.
- Real aggregate-data-backed metrics once volume exists.
- A founder-facing view of captured demo leads/runs (currently DB-only).
