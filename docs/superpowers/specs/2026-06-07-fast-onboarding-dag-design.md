# Fast Onboarding Generation DAG — emails visible in <15 s

**Date:** 2026-06-07
**Status:** Approved by founder (parallel DAG + Haiku extraction; template-pregen off the critical path)
**Baseline (prod, 2026-06-07 11:02 walk):** URL submit → starter emails ready in **~48 s**, strictly sequential: crawl+extraction 16.3 s → KB seed + founder synthesis 13.4 s → brand capture 9.8 s → template pregen 3.8 s → starters 4.5 s.

## Decision

Restructure into a parallel DAG. Evidence (dependency audit, file:line in the exploration report) shows four false dependencies:

1. Brand capture consumes only `projectId + homepageUrl + founderId` — yet today it waits for the entire import. → **Enqueue at t=0.**
2. Starter emails consume only `BrandProfile` (+ optional `ProductFacts` + `project.homepageUrl`) — they render their own compositions and never read Template rows. → **Fire starters on brand-profile-saved; template-pregen becomes a background sibling, not a prerequisite.**
3. Extraction consumes only homepage + pricing text — not the inner-page crawl. → **Start extraction right after the root+pricing fetch; crawl in parallel.**
4. Founder synthesis + KB seeding feed nothing on the starter path (only later draft generation). → **Run after `ready` status; off the critical path.**

Plus two latency changes: vision+voice passes inside brand capture run in parallel (currently sequential), and product-facts extraction switches **Sonnet → Haiku 4.5** (structured field extraction; ~8–12 s → ~3–5 s).

**Expected timeline:** brand profile ~7–8 s · product facts ~6–8 s · starters +4–5 s → **emails ready ~12–13 s** (reveal poll adds ≤2 s display latency). `OnboardingImport.ready` flips when facts persist (~7–9 s) — semantically correct: "site read".

## Backend changes

### 1. Brand capture enqueued at POST time

`OnboardingImportService.startImport()` additionally calls `brandProfile.enqueueCaptureIfNeeded(projectId, homepageUrl, founderId)` (already idempotent — guards on `findActive === null`), fire-and-forget with its own catch. The existing enqueue at the END of `autoImport()` is removed (redundant; the brand-profile service's self-healing path still covers re-captures). The `@Optional()` injection pattern and its paramtypes comment are preserved.

### 2. Vision + voice in parallel

`BrandProfileService.capture()`: the two passes are independent (image+palette vs headline copy). Wrap in `Promise.all`. Per-pass error semantics unchanged (whatever each pass's failure handling is today, keep it — parallelizing must not change what happens when one pass fails).

### 3. Import job restructure — critical path vs background

`autoImport()` splits into two phases (same service, two methods):

- **`importCriticalPath()`**: fetch root + pricing → run extraction (now Haiku) **in parallel with** the inner-page crawl (`Promise.all`) → persist ProductFacts. Returns the crawled pages + texts for phase 2.
- **`seedKnowledge()`**: KB source seeding (homepage, pricing, inner pages) + founder-profile synthesis — exactly today's steps 4–4c, unchanged internally.

`OnboardingImportProcessor.process()` becomes: `running` → `importCriticalPath()` → **set `ready`** → `seedKnowledge()` (own try/catch; a seeding failure logs but does NOT flip the status — the site WAS read). Job stays active during seeding; that's fine.

The fetcher currently bundles root+pricing+crawl in one `fetch()` — split or parameterize so the critical path can start extraction without awaiting the crawl. Crawl failures remain non-fatal (root-only import still works).

### 4. Starters fired from brand-profile-saved; single enqueue authority

Today template-pregen is enqueued from TWO sites (brand-capture processor AND brand-profile service "capture path" — the duplicate jobs observed in prod logs), and starters are enqueued from the template-pregen processor.

New wiring — exactly ONE enqueue site, in `BrandProfileService` where the profile is saved (the site that has the `capturedVersion === 1` / self-healing `projectTemplateCount === 0` logic):

- enqueue `template-pregenerate` (background; first-activation/self-heal gating unchanged)
- enqueue `onboarding-starter-email` directly (first-activation gating)

The starter enqueue inside `template-pregenerate.processor.ts` is removed. The duplicate template-pregen enqueue in `brand-capture.processor.ts` is removed. Net: each job enqueued exactly once per first activation.

### 5. Starters wait briefly for facts

`StarterEmailService.generateAll()`: before generating, if `ProductFacts` is absent, poll for it up to **10 s** (1 s interval), then proceed regardless (the generator already treats facts as optional/non-fatal). With Haiku extraction, facts (~6–8 s) normally beat brand capture (~7–8 s), so the wait is usually 0 — this is a race-safety net, not a designed delay.

### 6. Extraction model default → Haiku 4.5

`ANTHROPIC_EXTRACTION_MODEL` default in `packages/shared/src/schemas/env.ts` changes from `claude-sonnet-4-5-20250929` to `claude-haiku-4-5-20251001`; re-run `pnpm generate:env` (mirror in `scripts/generate-env-example.ts` if the default is duplicated there).

**Deploy note:** prod reads env from the droplet's `.env` — if `ANTHROPIC_EXTRACTION_MODEL` is explicitly set there, it must be updated (or removed to inherit the new default) at deploy time, else prod silently stays on Sonnet.

**Quality gate before ship:** run the extraction prompt with Haiku 4.5 against 2–3 real sites (e.g. vibereception.com, startclaw.ai) and compare field completeness (product_name, value_prop, tariffs, features) against Sonnet output. Ship only if comparable.

## Frontend changes

None required. The reveal already renders the in-flight → writing → emails progression from `import-status` + starter rows; `ready` simply arrives sooner and emails appear while `seedKnowledge` continues in the background. Step-2 facts hydration keys on ProductFacts, which persists before `ready`.

## Out of scope

- Sonnet background re-extraction ("refinement" option — rejected for now).
- Crawl page-count/byte-budget changes, embedding model, draft-generation models.
- Any change to the 8 trigger rules, draft lifecycle, or template composition logic.

## Failure paths

- Extraction fails → critical path throws → processor sets `failed` (existing behavior). Crawl failure alone is non-fatal (root-only).
- Brand capture fails at t=0 → starters/template never enqueue → reveal stalls to the existing 120 s "taking longer" copy; the brand-profile self-heal path can recover on a later touch. Same blast radius as today, just earlier.
- `seedKnowledge()` fails after `ready` → logged; founder sees emails normally; KB is thinner until a manual KB add. Acceptable: this was already non-fatal today.
- Facts never appear within 10 s → starters generate ungrounded (today's documented optional-facts behavior).

## Testing

- `startImport` enqueues brand capture (and still enqueues the import job; idempotency unchanged).
- `capture()` runs vision+voice concurrently (assert both invoked; merged result identical to sequential; one-pass-fails semantics unchanged).
- Processor ordering: `ready` is set after facts persist and BEFORE seeding; seeding failure does not alter `ready`.
- `importCriticalPath` runs extraction and crawl concurrently; extraction input is root+pricing only.
- Single-enqueue wiring: template-pregen processor no longer enqueues starters; brand-capture processor no longer enqueues template-pregen; brand-profile service enqueues each exactly once (first-activation gating preserved).
- `generateAll` facts-wait: absent facts → polls, proceeds after timeout (fake timers); present facts → no wait.
- env default change reflected in `.env.example` (generate:env check green).
- Full api + web suites, typecheck, build green. Manual quality gate: Haiku extraction comparison on 2–3 real sites.
