# CTA Ground-Truth URL Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Stop outbound emails from shipping wrong/hallucinated CTA links by making the founder's ground-truth domain (homepage / brand-capture URL) win over a model-generated guess — accepting the model's URL only when it is same-origin as a known ground-truth URL.

**Architecture:** Add one pure helper, `pickGroundTruthCtaUrl(modelUrl, ...groundTruthUrls)`, that returns the model URL only if it is usable AND same-host as a ground-truth URL (legit deep links survive), else the first usable ground-truth URL, else (no ground truth at all) the model URL, else null. Apply it at every generator that currently trusts the model's URL first: starter emails, per-user drafts, cohort drafts. Pass the real homepage to the cohort generator (today it gets none). Remove the silent `https://example.com` hard-fallback so a broken link fails closed instead of shipping example.com.

**Tech Stack:** NestJS 11 + Prisma 6, Jest (TZ=UTC). Anthropic Claude (draft gen).

**Branch:** `fix/cta-ground-truth-url` (created off `main`).

**Root cause (confirmed):** `component-data-generator.service.ts:288` and the cohort/per-user paths resolve the CTA with the model's candidate FIRST (`resolveCtaUrl(slots.ctaUrl, homepageUrl, capturedFromUrl)` returns the first *usable* URL). The existing guard rejects `#`/empty/relative but accepts a valid-but-wrong absolute URL the model invents, so it ships over the known-good homepage. When nothing is usable, the starter renderer falls back to `https://example.com` (`starter-email.renderer.ts:41`).

---

## Context (read first)

- `services/api/src/modules/templates/components/resolve-cta-url.ts` — `isUsableCandidateUrl(v)` (absolute http(s), not `#`/empty/relative) and `resolveCtaUrl(candidate, ...fallbacks)` (first usable). KEEP both; ADD the new helper here.
- `services/api/src/modules/templates/components/component-data-generator.service.ts:284-295` — starter CTA resolution (the `resolveCtaUrl(slots.ctaUrl, project?.homepageUrl, brandProfile.capturedFromUrl)` call + the throw-on-null).
- `services/api/src/modules/onboarding-starter/starter-email.renderer.ts:41,137-155` — `HARD_FALLBACK_URL = 'https://example.com'` and `rewriteCtaUrls(composition, homepageUrl)`.
- `services/api/src/modules/ai-engine/draft-orchestrator.service.ts:307` (passes `primaryUrl: normalizePrimaryUrl(project.homepageUrl)` to the LLM) and `:500` (`ctaUrl: parsed.cta_url` persisted). `project.homepageUrl` is already selected (`:154`).
- `services/api/src/modules/ai-engine/cohort/cohort-draft-generator.service.ts:48-96` (prompt + `CohortLlmOutputSchema.cta_url`), `:282` (`cta_url: parsed.data.cta_url` persisted). No `primaryUrl` reaches this prompt today.
- `services/api/src/modules/templates/components/legacy-to-composition.ts:125-129` — `resolveCtaUrl(slots.cta_url, 'https://example.com')` hardcode.

**Conventions:** Conventional Commits, lowercase subject (commitlint), NO Co-Authored-By / AI attribution. No `any`, no floating promises. api tests TZ=UTC.

---

## Task 1: Keystone — `pickGroundTruthCtaUrl` helper

**Files:** `services/api/src/modules/templates/components/resolve-cta-url.ts` (+ its spec `resolve-cta-url.spec.ts`).

- [ ] **Step 1: Write failing tests.** Add to `resolve-cta-url.spec.ts` (import `pickGroundTruthCtaUrl`):

```ts
describe('pickGroundTruthCtaUrl', () => {
  const HOME = 'https://acme.io';
  it('keeps a same-origin model URL (legit deep link)', () => {
    expect(pickGroundTruthCtaUrl('https://acme.io/get-started', HOME)).toBe('https://acme.io/get-started');
  });
  it('rejects an off-origin model URL and uses the ground-truth homepage', () => {
    expect(pickGroundTruthCtaUrl('https://example.com/signup', HOME)).toBe('https://acme.io');
  });
  it('treats host case-insensitively / ignores path when comparing origin', () => {
    expect(pickGroundTruthCtaUrl('https://ACME.io/x', HOME)).toBe('https://ACME.io/x');
  });
  it('falls back to the first usable ground-truth when model URL is "#"/empty', () => {
    expect(pickGroundTruthCtaUrl('#', null, HOME)).toBe(HOME);
    expect(pickGroundTruthCtaUrl('', HOME)).toBe(HOME);
  });
  it('uses the model URL only when NO ground-truth exists at all', () => {
    expect(pickGroundTruthCtaUrl('https://whatever.com', null, undefined)).toBe('https://whatever.com');
  });
  it('returns null when nothing is usable', () => {
    expect(pickGroundTruthCtaUrl('#', null, '')).toBeNull();
  });
  it('matches a later ground-truth host (captured URL) when homepage is absent', () => {
    expect(pickGroundTruthCtaUrl('https://acme.io/x', null, 'https://acme.io')).toBe('https://acme.io/x');
  });
});
```

- [ ] **Step 2: Run → FAIL.** `cd services/api && pnpm exec jest src/modules/templates/components/resolve-cta-url.spec.ts -t pickGroundTruthCtaUrl` → not a function.

- [ ] **Step 3: Implement.** Append to `resolve-cta-url.ts`:

```ts
/** Lowercased host of an absolute URL, or null when unparseable. */
function hostOf(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  try {
    return new URL(value.trim()).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Resolve a CTA URL that trusts the founder's ground-truth domain over a
 * model-generated guess.
 *
 *   1. If the model URL is usable AND same-host as a ground-truth URL → use it
 *      (preserves legitimate deep links the model surfaced from the KB).
 *   2. Else if any ground-truth URL is usable → use the first one (bare homepage).
 *   3. Else if the model URL is usable (no ground truth to compare at all) → use it.
 *   4. Else null (caller decides — never ship a placeholder like example.com).
 *
 * Why: `resolveCtaUrl` returns the first *usable* URL, so a valid-but-WRONG
 * absolute URL the model invents wins over the known-good homepage. This helper
 * makes ground truth authoritative and only honours the model's URL on-origin.
 */
export function pickGroundTruthCtaUrl(
  modelUrl: string | null | undefined,
  ...groundTruth: Array<string | null | undefined>
): string | null {
  const truth = groundTruth.filter(isUsableCandidateUrl).map((u) => (u as string).trim());
  if (isUsableCandidateUrl(modelUrl)) {
    const modelHost = hostOf(modelUrl);
    if (truth.length === 0) return (modelUrl as string).trim();
    if (modelHost !== null && truth.some((t) => hostOf(t) === modelHost)) {
      return (modelUrl as string).trim();
    }
  }
  return truth[0] ?? null;
}
```

- [ ] **Step 4: Run → PASS.** Same command → all green.

- [ ] **Step 5: Commit.**
```bash
git add services/api/src/modules/templates/components/resolve-cta-url.ts services/api/src/modules/templates/components/resolve-cta-url.spec.ts
git commit -m "feat(api): pickGroundTruthCtaUrl — founder domain wins over model guess"
```

---

## Task 2: Starter emails — use ground-truth + drop example.com

**Files:** `component-data-generator.service.ts`, `starter-email.renderer.ts`, their specs.

- [ ] **Step 1: Failing test (generator).** In `component-data-generator.service.spec.ts`, add/adjust a case: given a model `ctaUrl` on a different host than `project.homepageUrl`, the resolved CTA equals `homepageUrl` (not the model URL). (Mock the project's `homepageUrl` and `brandProfile.capturedFromUrl`; assert the composed CTA component's url.) If the spec can't easily reach the composed url, assert via the `resolveCtaUrl`→`pickGroundTruthCtaUrl` swap by spying. Keep one case where a same-origin model URL is preserved.

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement.** In `component-data-generator.service.ts:288`, swap:
```ts
const ctaUrl = pickGroundTruthCtaUrl(slots.ctaUrl, project?.homepageUrl, brandProfile.capturedFromUrl);
```
(Add `pickGroundTruthCtaUrl` to the import from `./resolve-cta-url.js`. Keep the `if (!ctaUrl) throw` fail-closed block as-is.)

In `starter-email.renderer.ts`: change `rewriteCtaUrls` so the last resort is the founder's `homepageUrl`, never `https://example.com`. Replace `resolveCtaUrl(c.url, homepageUrl) ?? HARD_FALLBACK_URL` with `pickGroundTruthCtaUrl(c.url, homepageUrl) ?? homepageUrl ?? c.url`, and if the final value is still not usable, throw (fail closed) rather than ship a placeholder. Remove the `HARD_FALLBACK_URL = 'https://example.com'` constant and its uses (both primary and `secondaryLink`). Update the file header comment that references the example.com fallback.

- [ ] **Step 4: Run → PASS** (generator + renderer specs). Update any renderer test asserting the old example.com fallback to assert homepage / throw instead.

- [ ] **Step 5: Commit.** `fix(api): starter emails resolve CTA to the founder domain, not example.com`

---

## Task 3: Per-user drafts — guard the model's cta_url

**Files:** `draft-orchestrator.service.ts` (+ spec).

- [ ] **Step 1: Failing test.** In `draft-orchestrator.spec.ts`, simulate the LLM returning `cta_url` on a foreign host while `project.homepageUrl` is `https://acme.io`; assert the persisted `Draft.ctaUrl` is `https://acme.io` (ground truth), and that a same-origin `cta_url` (e.g. `https://acme.io/invite`) is preserved.

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement.** At `draft-orchestrator.service.ts:500`, before persisting, replace `ctaUrl: parsed.cta_url` with a guarded value:
```ts
ctaUrl: pickGroundTruthCtaUrl(parsed.cta_url, project.homepageUrl) ?? parsed.cta_url,
```
(Import `pickGroundTruthCtaUrl` from `../templates/components/resolve-cta-url.js`. The `?? parsed.cta_url` preserves today's behavior when there is no homepage to compare. `project.homepageUrl` is already selected at `:154`.)

- [ ] **Step 4: Run → PASS.**

- [ ] **Step 5: Commit.** `fix(api): per-user draft CTA honours the founder domain over model guess`

---

## Task 4: Cohort drafts — pass homepage + guard cta_url

**Files:** `cohort-draft-generator.service.ts` (+ spec).

- [ ] **Step 1: Failing test.** In `cohort-draft-generator.spec.ts`: (a) assert the generator includes the project's homepage URL in the prompt it sends (so the model has ground truth); (b) given a model `cta_url` on a foreign host, assert the persisted `CohortDraft.cta_url` is the homepage; same-origin preserved.

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement.** (a) Thread the project's `homepageUrl` (normalized via `normalizePrimaryUrl`) into the generator and include it in the user prompt with an instruction mirroring the per-user prompt ("use this URL for the CTA unless the knowledge base has a more specific path on the same domain"). Source `homepageUrl` the same way the orchestrator does (select it where the cohort generator loads the project, or pass it in from the caller). (b) At `:282`, guard the persisted value: `cta_url: pickGroundTruthCtaUrl(parsed.data.cta_url, homepageUrl) ?? parsed.data.cta_url`.

- [ ] **Step 4: Run → PASS.**

- [ ] **Step 5: Commit.** `fix(api): cohort generator gets the founder URL and guards the CTA`

---

## Task 5: Legacy template conversion + final review

**Files:** `legacy-to-composition.ts` (+ spec), then whole-branch review.

- [ ] **Step 1: Implement.** In `legacy-to-composition.ts:125-129`, stop hardcoding `https://example.com`. Since conversion has no project context, prefer the legacy `slots.cta_url` only if usable; otherwise leave the CTA component's url empty/sentinel for the downstream renderer to resolve against project context (the render path now resolves to homepage). Concretely: `resolveCtaUrl(typeof slots.cta_url === 'string' ? slots.cta_url : null)` (drop the `'https://example.com'` fallback arg); if null, set the component url to `''` so `rewriteCtaUrls` (Task 2) resolves it against the real homepage at render time. Add/adjust the spec to assert example.com is no longer produced.

- [ ] **Step 2: Verify.** `cd services/api && pnpm exec jest src/modules/templates src/modules/ai-engine src/modules/onboarding-starter` → green. `pnpm turbo check-types lint --filter=@ai-revenue-manager/api` → clean.

- [ ] **Step 3: Commit.** `fix(api): legacy template conversion no longer hardcodes example.com`

- [ ] **Step 4: Final review.** Dispatch a reviewer over `git diff main...fix/cta-ground-truth-url`: confirm `pickGroundTruthCtaUrl` logic (same-origin keep, off-origin → homepage, no-ground-truth → model, else null); confirm every generator (starter, per-user, cohort) now routes its model URL through it; confirm `https://example.com` no longer appears as a shipped CTA anywhere (grep the diff for `example.com`); confirm cohort prompt now includes the homepage; no `any`, no floating promises; fail-closed preserved (no silent broken link).

---

## Self-Review Notes

- **Spec coverage:** ground-truth-wins → Task 1 helper; starter (the reported bug) → Task 2; per-user → Task 3; cohort (no-URL gap) → Task 4; legacy example.com → Task 5. Footer social/logo + unsubscribe-base are founder/env config (not model-generated) — out of scope for this fix, noted in the audit, no task.
- **Type consistency:** `pickGroundTruthCtaUrl(modelUrl, ...groundTruth): string | null` identical across Task 1 (def) and Tasks 2–4 (callers). `isUsableCandidateUrl`/`hostOf` are internal to resolve-cta-url.ts.
- **Behavior parity:** every caller keeps a `?? <model/home>` so the no-ground-truth path never regresses to null where a URL exists today; the only intended behavior change is rejecting off-origin model URLs and never shipping example.com.
