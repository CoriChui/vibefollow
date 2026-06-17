# Public Demo (Lead-Magnet Tool) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A standalone public, no-login tool (served at `try.vibefollow.com`) where a prospect enters email + product URL, becomes a saved lead, and sees a streamed personalized lifecycle email for their product — annotated with send-day and estimated open/CTA % — ending in a sign-up CTA.

**Architecture:** New ephemeral `DemoModule` in `services/api` (no persisted Project) exposing two `@Public()` endpoints (`/api/demo/start`, `/api/demo/generate` SSE), backed by small focused services (extraction, generation, metrics, timing, lead). New `demo_leads`/`demo_runs` tables. IP-keyed rate limit (reusing `RateLimitService`) + daily LLM-spend cap. A standalone `/demo` route in `apps/web` with minimal chrome.

**Tech Stack:** NestJS 11 + Prisma 6 (Jest, TZ=UTC), Anthropic Haiku, Vite + React 19 + React Router 7 (Vitest), SSE.

**Branch:** `feat/public-demo` (created off `main`).

**Spec:** `docs/superpowers/specs/2026-06-17-public-demo-design.md`.

---

## Context the implementer needs (read first)

- **Haiku call pattern:** `services/api/src/modules/templates/components/component-data-generator.service.ts:223-242` — `this.anthropic.getClient().messages.create({ model: 'claude-haiku-4-5-20251001', tools:[...], tool_choice:{type:'tool',name:TOOL}, ... })` then read the `tool_use` block. `AnthropicProvider` (`ai-engine/anthropic.provider.ts`) exposes `getClient()`. Mirror this for extraction + generation.
- **Homepage fetch:** `services/api/src/modules/knowledge-base/onboarding-import/homepage-pricing.fetcher.ts` — `HomepagePricingFetcher.fetchCore(url): Promise<{ homepageText, pricingText }>` with timeout/size guards. Reuse for extraction.
- **SSE controller pattern:** `services/api/src/modules/chat/transcribe.controller.ts:36-55` — `@Post` with `@Res() res`, set `text/event-stream` headers, `res.flushHeaders()`, then `res.write('event: x\ndata: {...}\n\n')`. `chat/chat.sse-events.ts` has SSE framing helpers — reuse/mirror.
- **Rate limit:** `common/rate-limit/rate-limit.service.ts` — `RateLimitService.consume(key): { allowed, remaining, resetAt }` (generic key). The existing `RateLimitGuard` keys on `req.project.id` and is NOT usable here; the demo guard keys on client IP instead.
- **Public routes:** `@Public()` from `modules/auth/decorators/public.decorator.ts` (sets `isPublic` metadata; the global JWT guard skips it).
- **CTA policy:** `pickGroundTruthCtaUrl` in `templates/components/resolve-cta-url.ts` — CTA href = origin root of the product domain.
- **Canonical triggers:** `TriggerRule` enum (welcome, onboarding_stall, activation_nudge, conversion_push, at_risk_winback, churned_reactivation, trial_expiring, payment_failed, plan_limit_upsell, renewal_reminder, custom_segment). `STANDARD_EVENT_NAMES` in `@ai-revenue-manager/shared`.
- **Env schema:** `packages/shared/src/schemas/env.ts` (`baseSchema`); mirror in `scripts/generate-env-example.ts`; run `pnpm generate:env`. `ANTHROPIC_EXTRACTION_MODEL` already defaults to haiku.
- **Web routing:** `apps/web/src/App.tsx:48` `createBrowserRouter([...])`; public no-shell routes like `/unsubscribe/:token` (`:66`). Add a top-level `/demo` route.

**Conventions:** Conventional Commits, lowercase subject, NO AI attribution. No `any`, no floating promises. `{ data }` / `{ errors:[{code,message}] }` envelopes. Web uses `ui/` primitives. api tests TZ=UTC.

**Shared contracts (used across tasks — keep identical):**
```ts
// product context + inferred events (extraction → generate → frontend)
interface DemoProductContext { productName: string; oneLiner: string; audience: string; keyActions: string[]; domain: string; }
interface DemoEvent { key: string; label: string; triggerRule: TriggerRule; }      // TriggerRule from @prisma/client
interface DemoEmail { subject: string; bodyHtml: string; bodyText: string; ctaLabel: string; ctaUrl: string; reasoning: string; }
interface DemoEstimate { openRatePct: number; ctaRatePct: number; basis: string; } // ints/float, labeled estimate
interface DemoSendDay { day: number; copy: string; }                                // e.g. {day:3, copy:'~3 days after they go quiet'}
```

---

## Task 1: Env vars + Prisma models + migration

**Files:** `packages/shared/src/schemas/env.ts`, `scripts/generate-env-example.ts`, `.env.example`, `services/api/prisma/schema.prisma`, new migration dir.

- [ ] **Step 1: Add env vars.** In `env.ts` `baseSchema`, add (near `UNSUBSCRIBE_PUBLIC_URL_BASE`):
```ts
  DEMO_PUBLIC_URL_BASE: z.string().url().optional(),
  DEMO_SESSION_HMAC_SECRET: z.string().min(32).optional(),
  DEMO_DAILY_LLM_CAP_USD: z.coerce.number().positive().default(25),
```
Mirror the three in `scripts/generate-env-example.ts`, then run `pnpm generate:env` and confirm `.env.example` updated (the repo's `generate:env --check` runs in CI/pre-push).

- [ ] **Step 2: Add Prisma models.** Append to `services/api/prisma/schema.prisma` the `DemoLead` + `DemoRun` models exactly as in the spec's "Data model" section (no FK to Project; `@@map("demo_leads")`/`@@map("demo_runs")`; indexes on createdAt/domain/leadId; `DemoRun.lead` relation `onDelete: Cascade`).

- [ ] **Step 3: Create the migration.** Run `pnpm --filter @ai-revenue-manager/api exec prisma migrate dev --name demo_lead_magnet --create-only`, review the generated SQL (two `CREATE TABLE`s + indexes), then apply it locally with `prisma migrate dev`. Confirm `prisma generate` produces the `DemoLead`/`DemoRun` client types.

- [ ] **Step 4: Typecheck + commit.** `pnpm turbo check-types --filter=@ai-revenue-manager/api --filter=@ai-revenue-manager/shared` → clean.
```bash
git add packages/shared/src/schemas/env.ts scripts/generate-env-example.ts .env.example services/api/prisma
git commit -m "feat(api): demo lead-magnet env vars + demo_leads/demo_runs models"
```

---

## Task 2: `DemoMetricsService` (pure estimate)

**Files:** Create `services/api/src/modules/demo/demo-metrics.service.ts` + `.spec.ts`.

- [ ] **Step 1: Failing tests.**
```ts
import { DemoMetricsService } from './demo-metrics.service.js';
describe('DemoMetricsService.estimate', () => {
  const svc = new DemoMetricsService();
  it('anchors on the trigger benchmark and is deterministic', () => {
    const a = svc.estimate({ triggerRule: 'welcome', subject: 'Welcome to Acme, Jane', bodyText: 'Short clear body. One CTA.' });
    const b = svc.estimate({ triggerRule: 'welcome', subject: 'Welcome to Acme, Jane', bodyText: 'Short clear body. One CTA.' });
    expect(a).toEqual(b);                               // deterministic
    expect(a.openRatePct).toBeGreaterThan(0);
    expect(a.basis).toContain('welcome');
  });
  it('winback opens lower than welcome', () => {
    const w = svc.estimate({ triggerRule: 'welcome', subject: 'Hi', bodyText: 'x' });
    const r = svc.estimate({ triggerRule: 'at_risk_winback', subject: 'Hi', bodyText: 'x' });
    expect(r.openRatePct).toBeLessThan(w.openRatePct);
  });
  it('spam words reduce, clamps stay in range', () => {
    const clean = svc.estimate({ triggerRule: 'welcome', subject: 'Your first step', bodyText: 'body' });
    const spam = svc.estimate({ triggerRule: 'welcome', subject: 'FREE!!! ACT NOW WINNER', bodyText: 'body' });
    expect(spam.openRatePct).toBeLessThan(clean.openRatePct);
    expect(spam.openRatePct).toBeGreaterThanOrEqual(15);
    expect(clean.openRatePct).toBeLessThanOrEqual(70);
  });
});
```
- [ ] **Step 2: Run → FAIL.** `cd services/api && pnpm exec jest src/modules/demo/demo-metrics.service.spec.ts`
- [ ] **Step 3: Implement.** A `@Injectable()` `DemoMetricsService` with a per-trigger-family base table (`{openBase, ctaBase}`), deterministic heuristic deltas (subject length sweet spot 28–55 chars +; personalization token like a capitalized name or `{first_name}` +; urgency words small ±; spam words `/free|winner|act now|!!!|\$\$\$/i` −; single CTA +; clamps open∈[15,70], cta∈[0.5,8]), returning `DemoEstimate` with a `basis` string naming the trigger benchmark + applied factors. Cite the benchmark source in a comment. No randomness (deterministic).
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit.** `feat(api): demo metrics estimate (benchmark + heuristic, labeled)`

---

## Task 3: `DemoTimingService` (send-day)

**Files:** Create `services/api/src/modules/demo/demo-timing.service.ts` + `.spec.ts`.

- [ ] **Step 1: Failing tests.**
```ts
import { DemoTimingService } from './demo-timing.service.js';
describe('DemoTimingService.sendDayFor', () => {
  const svc = new DemoTimingService();
  it('returns a day + human copy per trigger', () => {
    expect(svc.sendDayFor('onboarding_stall')).toEqual({ day: 3, copy: expect.stringContaining('3') });
    expect(svc.sendDayFor('trial_expiring').day).toBeGreaterThan(0);
  });
  it('covers every TriggerRule (no undefined)', () => {
    for (const t of ['welcome','onboarding_stall','activation_nudge','conversion_push','at_risk_winback','churned_reactivation','trial_expiring','payment_failed','plan_limit_upsell','renewal_reminder','custom_segment'] as const) {
      expect(svc.sendDayFor(t).copy.length).toBeGreaterThan(0);
    }
  });
});
```
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.** A constant `Record<TriggerRule, DemoSendDay>` map (e.g. welcome→{day:0,'immediately on signup'}, onboarding_stall→{day:3,'~3 days after they go quiet'}, trial_expiring→{day:12,'~2 days before the trial ends'}, etc.), each comment-tied to the live rule's timing. `sendDayFor(t)` returns the entry (typed-exhaustive so a missing trigger is a compile error).
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit.** `feat(api): demo send-day mapping per trigger`

---

## Task 4: `DemoExtractionService` (homepage → context + events)

**Files:** Create `services/api/src/modules/demo/demo-extraction.service.ts` + `.spec.ts`.

- [ ] **Step 1: Failing tests** (mock `HomepagePricingFetcher` + `AnthropicProvider.getClient().messages.create`):
```ts
// analyze(url): returns { productContext, events } on success; { needsDescription:true } on fetch failure;
// per-domain cache: second call for same domain does NOT re-fetch/re-call Haiku.
```
Write three tests: success returns context + ≥3 events each with a valid `triggerRule`; fetch throw → `{ needsDescription: true }` (no Haiku call); cache hit → fetcher + anthropic called once across two `analyze` calls for the same normalized domain. Use a fake Anthropic client returning a `tool_use` block with the structured payload, mirroring how `component-data-generator.service.spec.ts` fakes the client.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.** `@Injectable()` with constructor `(fetcher: HomepagePricingFetcher, anthropic: AnthropicProvider)`. `analyze(productUrl)`:
  - normalize domain (reuse `normalize-primary-url` if helpful); check an in-memory `Map<domain, {value, expiresAt}>` (TTL 15 min) — return cached on hit.
  - `await fetcher.fetchCore(productUrl)`; on throw → return `{ needsDescription: true }`.
  - One Haiku `messages.create` with a single tool whose schema yields `{ productName, oneLiner, audience, keyActions[], events: {key,label,triggerRule}[] }` (instruct: infer 4–6 lifecycle events that map to the canonical TriggerRule set; the tool enum for `triggerRule` is the `TriggerRule` values). Parse the `tool_use` input; validate each event's `triggerRule ∈ TriggerRule` (drop invalid).
  - `analyzeFromDescription(text)`: same Haiku step over a one-line description instead of page text (fallback path).
  - cache + return `{ productContext, events }`.
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit.** `feat(api): demo extraction — homepage → product context + inferred events`

---

## Task 5: `DemoGenerationService` (context-only email)

**Files:** Create `services/api/src/modules/demo/demo-generation.service.ts` + `.spec.ts`.

- [ ] **Step 1: Failing tests** (fake Anthropic client returning a `tool_use` with `{subject, body, ctaLabel, reasoning}`):
```ts
// generate({ productContext, event }): returns DemoEmail; ctaUrl === origin root of productContext.domain
//   (via pickGroundTruthCtaUrl) regardless of any path the model emits; reasoning present.
```
Two tests: returns a `DemoEmail` with non-empty subject/body/reasoning; `ctaUrl` is the domain origin root even if the model returns a deep path (assert `pickGroundTruthCtaUrl` is applied).
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.** Mirror `component-data-generator`'s Haiku-tool call (model `claude-haiku-4-5-20251001`, `tool_choice` forcing a structured email tool). Prompt: "Write a {event.label} lifecycle email for {productName} ({oneLiner}), audience {audience}. One clear CTA. Warm, specific, no fake urgency." Tool output `{ subject, bodyText, bodyHtml?, ctaLabel, reasoning }`. Set `ctaUrl = pickGroundTruthCtaUrl(modelCtaUrl, productContext.domainAsUrl)` → domain root. If `bodyHtml` absent, derive minimal HTML from `bodyText` (wrap paragraphs + the CTA anchor). Return `DemoEmail`. (No DB, no project — context-only, matching the onboarding-starter approach.)
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit.** `feat(api): demo email generation (context-only, ground-truth CTA)`

---

## Task 6: `DemoModule` + controller (`/demo/start`, `/demo/generate` SSE) + lead persistence + guards

**Files:** Create `services/api/src/modules/demo/demo-lead.service.ts`, `demo-session.ts` (HMAC), `demo-rate-limit.guard.ts`, `demo.controller.ts`, `demo.module.ts`, dtos, `+ specs`. Modify `services/api/src/app.module.ts` (register `DemoModule`).

- [ ] **Step 1: HMAC session helper + DemoLeadService (TDD).**
  - `demo-session.ts`: `signDemoSession(leadId, secret): string` (HMAC-SHA256 over `{leadId, iat}`, base64url) + `verifyDemoSession(token, secret, maxAgeMs): { leadId } | null`. Unit-test sign→verify round trip, tamper → null, expiry → null.
  - `DemoLeadService`: `createLead({ email, domain, utm })` → `prisma.demoLead.create` returns row; `recordRun({ leadId, triggerRule, subject, bodyText, openRatePct, ctaRatePct, reasoning })` → `prisma.demoRun.create`. Unit-test with a mocked prisma.

- [ ] **Step 2: IP rate-limit guard + daily cap (TDD).**
  - `demo-rate-limit.guard.ts`: `canActivate` reads client IP (`req.ip` / `x-forwarded-for` first hop), calls `rateLimit.consume('demo:ip:' + ip)`; on `!allowed` throw 429 (mirror `RateLimitGuard`'s error envelope). No project requirement.
  - Daily LLM cap: a small `DemoBudgetService` (Redis INCR on a per-UTC-day key, compare to `DEMO_DAILY_LLM_CAP_USD`/approx-cost-per-run) OR reuse an existing counter util — `assertWithinDailyCap()` throws a 429 `demo_over_capacity` when exceeded. Unit-test the cap logic.

- [ ] **Step 3: DTOs + controller (`@Public()`), TDD via an integration spec.**
  - DTOs: `DemoStartDto { email (IsEmail), productUrl (IsUrl), utm? }`, `DemoGenerateDto { demoSessionId, event: {key,label,triggerRule(IsEnum TriggerRule)}, productContext }`.
  - `@Controller('demo')`, `@Public()` on the class, `@UseGuards(DemoRateLimitGuard)`:
    - `@Post('start')` → `DemoLeadService.createLead` → `DemoExtractionService.analyze` → return `{ data: { demoSessionId: signDemoSession(lead.id), productContext, events } }` (or `{ data: { needsDescription: true, demoSessionId } }`).
    - `@Post('generate')` SSE (`@Res() res`, mirror `transcribe.controller`): verify session (else 401 before headers), `assertWithinDailyCap()`, stream the email via `DemoGenerationService` (token/chunk events), then emit `event: insights\ndata: { sendDay, estimate }\n\n` (from `DemoTimingService` + `DemoMetricsService`), persist a `DemoRun`, end with `event: done`. Errors before first write → JSON 4xx; after → an `event: error` SSE then end.
  - Integration spec (`demo.controller.int-spec.ts`, mock the services): `/start` persists a lead + returns events; fetch-fail → needsDescription; `/generate` with a valid session streams + persists a run + emits insights; invalid session → 401; rate-limited → 429.
- [ ] **Step 4: Register + run.** Add `DemoModule` to `app.module.ts` imports. `cd services/api && pnpm exec jest src/modules/demo` → green. `pnpm turbo check-types --filter=@ai-revenue-manager/api` → clean.
- [ ] **Step 5: Commit.** `feat(api): public demo endpoints — start (lead+analyze) + generate (sse)`

---

## Task 7: Frontend — standalone `/demo` page

**Files:** Create `apps/web/src/routes/demo/demo.tsx` (page), `apps/web/src/lib/demo-client.ts`, supporting components under `apps/web/src/components/demo/` (`event-chips.tsx`, `inbox-email.tsx`, `insight-panel.tsx`); Modify `apps/web/src/App.tsx` (add `/demo` route). Tests: `demo.test.tsx`, `demo-client.test.ts`.

- [ ] **Step 1: Client (TDD).** `demo-client.ts`: `startDemo({email, productUrl, utm})` → POST `/demo/start` (returns `{demoSessionId, productContext, events}` | `{needsDescription, demoSessionId}`); `generateDemo({demoSessionId, event, productContext}, handlers)` → POST `/demo/generate`, parse the SSE stream (token, insights, done, error events) via `fetch` + `ReadableStream` reader (mirror `useVoiceRecording`/transcribe SSE parsing). Unit-test URL/method/body + SSE parse with a mocked fetch stream.
- [ ] **Step 2: Page + route (TDD).** Add to `App.tsx` router a top-level `{ path: '/demo', element: <DemoPage /> }` (no auth shell, like `/unsubscribe`). `DemoPage`: minimal centered single-column layout, one phase visible at a time:
  - **gate:** `<Input>` email + `<Input>` product URL → `startDemo`; if `needsDescription`, show a one-line description input that calls a description variant.
  - **events:** render `EventChips` (editable: rename/remove/add, select active) from `events`; default-select highest-impact.
  - **generate:** call `generateDemo`; render `InboxEmail` (real inbox styling: from/subject/body, streamed) + `InsightPanel` (send-day, estimated open%/CTA% with "estimated" label + basis, reasoning).
  - **regenerate / switch chip** → re-call generate (same session).
  - **CTA:** `<Button>` "Run this on your real users →" → `/auth/register` (or marketing sign-up).
  Use `ui/` primitives only; mobile-responsive (single column, stacks).
- [ ] **Step 3: Tests.** `demo.test.tsx`: gate submit → events render; selecting/editing a chip; generate streams into the inbox + insight panel shows estimated metrics + send-day; needsDescription fallback; CTA navigates. Mock `demo-client`.
- [ ] **Step 4: Run + typecheck + build.** `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/demo src/components/demo src/lib/demo-client.test.ts` → green; `pnpm turbo check-types build --filter=@ai-revenue-manager/web` → clean.
- [ ] **Step 5: Commit.** `feat(web): standalone /demo lead-magnet page (gate → events → email → insights → cta)`

---

## Task 8: Verification, subdomain note, final review

- [ ] **Step 1: Full gates.**
```
cd services/api && pnpm exec jest src/modules/demo
pnpm turbo check-types lint --filter=@ai-revenue-manager/api --filter=@ai-revenue-manager/web --filter=@ai-revenue-manager/shared
pnpm --filter @ai-revenue-manager/web exec vitest run
pnpm turbo build --filter=@ai-revenue-manager/web
```
All green.

- [ ] **Step 2: Subdomain (deploy step, document only).** Add a short note in `docs/deployment-runbook-2026-05-15.md` (or a new `docs/demo-subdomain.md`): `try.vibefollow.com` → edge-route/proxy to the web app serving `/demo`; set `DEMO_PUBLIC_URL_BASE=https://try.vibefollow.com`, `DEMO_SESSION_HMAC_SECRET` (≥32 chars), `DEMO_DAILY_LLM_CAP_USD` in prod env. This is infra, not code — do NOT attempt DNS from the plan.

- [ ] **Step 3: Final review.** Dispatch a reviewer over `git diff main...feat/public-demo`: endpoints are `@Public()` + IP-rate-limited + daily-capped (no project required, no auth bypass beyond intended); demo is fully ephemeral (no Project/TrackedUser writes; only demo_leads/demo_runs); generation is context-only (no DB-bound draft-orchestrator) and CTA = domain root via `pickGroundTruthCtaUrl`; metrics are deterministic + labeled estimate; lead saved before any LLM call; fallback path (needsDescription) works; HMAC session verified; no `any`/floating promises; env vars in both the Zod schema and `.env.example`.

---

## Self-Review Notes

- **Spec coverage:** entry gate + lead-first → Task 6; extraction + inferred events + fallback → Task 4; custom/editable events → Task 7; context-only generation + CTA root → Task 5; predicted metrics → Task 2; send-day → Task 3; SSE stream + persistence → Task 6; data model + env → Task 1; standalone page/subdomain → Task 7 + Task 8; abuse/cost (IP rate limit + daily cap) → Task 6. Non-goals untouched (no accounts/integrations/sequences).
- **Type consistency:** `DemoProductContext`/`DemoEvent`/`DemoEmail`/`DemoEstimate`/`DemoSendDay` (defined up top) are used identically by extraction (T4), generation (T5), metrics (T2), timing (T3), controller (T6), and the client/page (T7). `triggerRule` is the Prisma `TriggerRule` everywhere. `demoSessionId` produced by `signDemoSession` (T6 step1) and consumed by `/generate` (T6 step3) + the client (T7).
- **Risk note:** the highest-risk piece is context-only generation (T5) — explicitly mirror `component-data-generator`/onboarding-starter (which generate from context with no persisted user), NOT `draft-orchestrator` (DB-bound). The plan and spec both call this out.
- **No placeholders:** services have concrete signatures + tests; the bulky Haiku/SSE/React bodies point at the exact existing files to mirror (component-data-generator, transcribe.controller, unsubscribe route) — those are reuse instructions, not content gaps.
