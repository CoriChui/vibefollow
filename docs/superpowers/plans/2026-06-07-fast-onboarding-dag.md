# Fast Onboarding DAG Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Starter emails visible <15 s after URL submit (prod baseline 48 s) by parallelizing the onboarding generation pipeline.

**Architecture:** Brand capture enqueued at POST time; vision+voice passes parallel; import job split into critical path (root+pricing fetch → Haiku extraction ∥ inner crawl → facts persist → `ready`) and background knowledge seeding; starter emails fired from brand-profile-saved (template-pregen becomes a background sibling); single enqueue authority in BrandProfileService; starters briefly wait for facts.

**Spec:** `docs/superpowers/specs/2026-06-07-fast-onboarding-dag-design.md` (every implementer reads it first)

**Conventions for every task:**
- Repo root `/Users/konstantintsoy/Desktop/web/ai-followups`, branch `feat/fast-onboarding-dag`.
- API unit tests: `pnpm --filter @ai-revenue-manager/api exec jest <pattern>`. Int tests: `TESTURL=$(grep -m1 "^DATABASE_URL" services/api/.env | sed 's/DATABASE_URL=//; s/"//g; s|/ai_revenue_manager_db|/ai_revenue_manager_test_db|') && DOCKER_HOST=unix://$HOME/.docker/run/docker.sock DATABASE_URL="$TESTURL" pnpm --filter @ai-revenue-manager/api exec jest <pattern> --config jest-int.config.cjs`.
- Conventional Commits, lowercase, NO AI attribution. Hooks run (no --no-verify).
- KNOWN pre-existing failures (draft-orchestrator / draft-queue / send-orchestrator deadline wiring) are not yours.

---

### Task 1: Brand capture at t=0 + parallel vision/voice

**Files:**
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.service.ts` (+ its spec)
- Modify: `services/api/src/modules/brand-profile/brand-profile.service.ts` (+ its spec)

Steps (TDD per change):
1. `startImport()` — after the queue `add()` succeeds, fire-and-forget `this.brandProfile?.enqueueCaptureIfNeeded(projectId, homepageUrl, founderId)` with `.catch()` logging (mirror the exact `.then/.catch` style currently at the END of `autoImport()`, lines ~158-172). Guard on `this.brandProfile && founderId` like the existing site. Spec: startImport with a brandProfile mock → enqueueCaptureIfNeeded called with (projectId, homepageUrl, founderId); idempotent-return path (fresh queued/running row) does NOT call it.
2. Remove the brand-capture enqueue block from the end of `autoImport()` (the spec for autoImport that asserts it must flip to asserting it does NOT happen there).
3. `BrandProfileService.capture()` — run the vision pass and (copy extraction + voice pass) concurrently: `const copy = extractCopy(html); const [visionResult, voiceResult] = await Promise.all([runVisionPass({...}), runVoicePass({ copy, ... })]);`. IMPORTANT: read how each pass currently handles failure (does runVisionPass throw or return a fallback?) and preserve those exact semantics — if either pass throws today and aborts capture, Promise.all gives the same outcome; if they return fallbacks, nothing changes. The CostTracker `cost` is shared — check it's safe for concurrent `add()` calls (plain arithmetic object → fine; if it has non-atomic invariants, note it).
4. Spec: both passes invoked; merged result identical to sequential; budget check still after both.
5. Run brand-profile + onboarding-import unit suites; commit `feat(api): brand capture enqueued at import start; vision+voice parallel`.

---

### Task 2: Import job split — critical path sets `ready`, seeding goes background

**Files:**
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/homepage-pricing.fetcher.ts` (+ spec)
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.service.ts` (+ spec)
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.processor.ts` (+ spec)

Steps:
1. Fetcher: split `fetch()` so the critical path can start extraction without the inner crawl. Shape: `fetchCore(homepageUrl): Promise<{ homepageText, pricingText }>` (root via extractFromUrl + best-effort /pricing — exactly today's logic) and `crawlInner(homepageUrl): Promise<CrawledPage[]>` (today's crawlSite call; root markdown reuse is fine if the current implementation shares it — read the file first and keep one root fetch if that's how it works today; if crawlSite refetches the root, that duplicate fetch is the price of parallelism — note it in a comment and proceed: correctness over micro-optimization).
2. Service: replace `autoImport()` with two methods (keep `autoImport()` as a thin sequential wrapper ONLY if other callers/tests need it — grep first; the processor becomes the only caller):
   - `importCriticalPath(projectId, homepageUrl): Promise<CriticalPathResult>` — `fetchCore` → `Promise.all([extractor.extract({homepageText, pricingText}), fetcher.crawlInner(homepageUrl).catch(→ [])])` → persist ProductFacts (upsert, exactly today's) → return `{ extraction, homepageText, pricingText, crawledPages }`. Crawl failure non-fatal (empty array); extraction failure throws (critical).
   - `seedKnowledge(projectId, payload: CriticalPathResult): Promise<void>` — today's steps 4–4c verbatim (homepage source, pricing source, inner pages, founder synthesis), all failures logged-not-thrown as today.
3. Processor: `running` → `const payload = await service.importCriticalPath(...)` → `setStatus('ready')` → `await service.seedKnowledge(projectId, payload)` wrapped in its own try/catch (log `'knowledge seeding failed after ready'`; do NOT touch status). Failure of the critical path keeps today's `failed` handling.
4. Specs: processor ordering (ready written BEFORE seedKnowledge resolves — e.g. seedKnowledge mock asserts status already 'ready' when invoked, or call-order array); seeding rejection → status stays ready, processor resolves; criticalPath: extraction + crawl run concurrently (both started before either resolves — use deferred promises), crawl rejection → facts still persisted with empty crawledPages, extraction rejection → throws.
5. Update `onboarding-import.e2e-spec.ts` only if it referenced `autoImport` internals (it tests the HTTP contract — likely untouched).
6. Run suites; commit `feat(api): import critical path sets ready before knowledge seeding; extraction parallel with crawl`.

---

### Task 3: Single enqueue authority — starters fire on brand-profile-saved + facts wait

**Files:**
- Modify: `services/api/src/modules/brand-profile/brand-profile.service.ts` (+ spec)
- Modify: `services/api/src/modules/brand-profile/brand-capture.processor.ts` (+ spec)
- Modify: `services/api/src/modules/templates/template-pregenerate.processor.ts` (+ spec)
- Modify: `services/api/src/modules/onboarding-starter/starter-email.service.ts` (+ spec)

Steps:
1. `brand-profile.service.ts` capture path (the `shouldEnqueue` block ~line 381): alongside the template-pregenerate enqueue, add the starter-email enqueue with the SAME gating used today by template-pregenerate.processor (`triggeredBy === 'first_activation'`, i.e. here: `capturedVersion === 1`): `await this.starterEmailQueue.add(STARTER_EMAIL_JOB_NAME, { projectId }, { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 100, removeOnFail: 100 })` (inject `@InjectQueue(QueueName.OnboardingStarterEmail)`; import the job-name constant). Comment: starters depend only on BrandProfile — template-pregen runs as a background sibling, not a prerequisite (spec §4).
2. `brand-capture.processor.ts`: remove its template-pregenerate enqueue block entirely (duplicate site observed in prod logs; the service path above is the single authority — its self-healing `projectTemplateCount === 0` logic covers everything the processor site did).
3. `template-pregenerate.processor.ts`: remove the starter-email enqueue block (lines ~53-65).
4. `starter-email.service.ts` `generateAll()`: before generating, wait briefly for ProductFacts:

```ts
  /** Starters are grounded in ProductFacts when available. Facts are written
   *  by the import critical path (~6-8s) and usually beat brand capture
   *  (~7-8s), but on a race loss we wait briefly rather than generating
   *  ungrounded copy. After the timeout we proceed without facts — the
   *  generator already treats them as optional. */
  private static readonly FACTS_WAIT_MS = 10_000;
  private static readonly FACTS_POLL_MS = 1_000;

  private async waitForProductFacts(projectId: string): Promise<void> {
    const deadline = Date.now() + StarterEmailService.FACTS_WAIT_MS;
    while (Date.now() < deadline) {
      const row = await this.prisma.productFacts.findUnique({ where: { projectId } });
      if (row) return;
      await new Promise((r) => setTimeout(r, StarterEmailService.FACTS_POLL_MS));
    }
    this.logger.warn({ projectId }, 'product facts not ready after wait — generating without them');
  }
```

Call it at the top of `generateAll()`. Specs with `jest.useFakeTimers({ doNotFake: [...] })` or legacy fake timers + advancing: facts present → zero waits; absent then appearing on 3rd poll → proceeds after ~3 s; never appearing → proceeds at 10 s with the warning.
5. Specs for the wiring: brand-profile capture path enqueues BOTH jobs exactly once on capturedVersion 1; brand-capture processor enqueues NOTHING; template-pregen processor no longer enqueues starters (its existing first_activation test flips to asserting no starter enqueue).
6. Run brand-profile + templates + onboarding-starter suites; commit `feat(api): starters fire on brand capture; single enqueue authority; facts wait`.

---

### Task 4: Haiku extraction default + verification

**Files:**
- Modify: `packages/shared/src/schemas/env.ts` (ANTHROPIC_EXTRACTION_MODEL default → `claude-haiku-4-5-20251001`)
- Modify: `scripts/generate-env-example.ts` ONLY if the default is mirrored there (grep first)
- Regenerate: `.env.example` via `pnpm generate:env`

Steps:
1. Change the default; `pnpm generate:env`; confirm `.env.example` diff shows the new default.
2. Full verification:
```bash
pnpm --filter @ai-revenue-manager/api exec jest src/modules/knowledge-base src/modules/brand-profile src/modules/templates src/modules/onboarding-starter
pnpm --filter @ai-revenue-manager/web exec vitest run
pnpm turbo check-types
pnpm turbo build --filter=@ai-revenue-manager/api --filter=@ai-revenue-manager/web
```
3. Commit `feat(api): haiku extraction default for sub-15s onboarding`.

**NOT in this task (controller does it before ship):** the Haiku-vs-Sonnet extraction quality gate on 2–3 real sites, and the prod `.env` check for an explicit ANTHROPIC_EXTRACTION_MODEL override.

---

## Self-Review Notes
- Spec §1→T1, §2→T1, §3→T2, §4→T3, §5→T3, §6→T4. Failure paths: extraction throw (T2 step 4), crawl non-fatal (T2), seeding-after-ready (T2), facts timeout (T3).
- Cross-task consistency: `STARTER_EMAIL_JOB_NAME` imported from onboarding-starter processor (exists today); brand-profile service gains a second queue injection — its spec's mock providers need the new `getQueueToken(QueueName.OnboardingStarterEmail)`.
- T2's fetcher split must keep the SSRF guard untouched (it lives in extractors/url.extractor.ts — not in scope).
