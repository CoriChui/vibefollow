# Reveal Build Feed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the reveal's 14 s pending pulse with a live build feed (real artifacts checking off) + welcome-first generation (first email ~3 s sooner).

**Architecture:** Backend: `generateAll` sequences welcome before the other two. Frontend: two poll-until-present hooks + presentational `BuildFeed` rendered through a new `pendingContent` slot on `StarterEmailPane`. No new endpoints.

**Spec:** `docs/superpowers/specs/2026-06-07-reveal-build-feed-design.md` (read before implementing)

**Conventions:** branch `feat/fast-onboarding-dag` (continues the DAG branch); API jest / web vitest commands as in the previous plan; Conventional Commits, no AI attribution; hooks run.

---

### Task 1: Welcome-first generation (backend)

**Files:** `services/api/src/modules/onboarding-starter/starter-email.service.ts` (+ spec)

- [ ] TDD: spec asserting welcome's `generateOne` (or per-moment generation path) RESOLVES before the other two moments' generation BEGINS (deferred promises / call-order array), and all three rows still end ready.
- [ ] Implementation: in `generateAll`, replace the single `Promise.all` over `STARTER_MOMENTS` with: await welcome's generation first, then `Promise.all` over the remaining moments. The pending-upsert preamble, facts wait, idempotency early-return, and double-catch fallback guarantees stay byte-identical. Add a comment: welcome first — the reveal auto-selects the first ready moment, so this cuts time-to-first-content by one generation (~3 s).
- [ ] Run: `pnpm --filter @ai-revenue-manager/api exec jest onboarding-starter` — green.
- [ ] Commit: `feat(api): welcome-first starter generation for earlier first content`

### Task 2: Hooks + BuildFeed + wiring (frontend)

**Files:**
- Create: `apps/web/src/lib/hooks/brand-profile-once.ts` (+ test), `apps/web/src/lib/hooks/product-facts-once.ts` (+ test), `apps/web/src/components/onboarding/build-feed.tsx` (+ test)
- Modify: `apps/web/src/lib/query-keys.ts`, `apps/web/src/components/onboarding/starter-email-pane.tsx` (+ test), `apps/web/src/components/onboarding/reveal-step.tsx` (+ test)

- [ ] Hooks (TDD, modeled on `useImportStatus`): `useBrandProfileOnce` polls `getBrandProfile` 2 s while `data?.active == null`, stops when active present; `useProductFactsOnce(projectId, importStatus)` polls `fetchProductFacts` 2 s while null, stops when present OR importStatus is `failed`/`none`. Query keys added in pattern.
- [ ] `BuildFeed` (TDD): props per spec §2 (pure presentational). Four lines: reading-domain (done on `ready` OR facts), brand (done on profile; artifact = 4 swatches with inline `style={{ backgroundColor: hex }}` + up to 3 tone words), product (done on facts; artifact = product_name + "n features · m plans" with pluralization), emails ("n of 3 ready"). In-flight = pulsing dot + present-tense; done = ✓ + past-tense. Tokens: font-mono labels, charcoal/cream/rounded-chip; no new deps. Test each combination incl. domain fallback ("your site") and actual hex assertions.
- [ ] Pane slot (TDD): `StarterEmailPane` gains `pendingContent?: ReactNode`; pending branch renders it when provided, else the existing `pendingLabel` pulse. Other branches untouched.
- [ ] Reveal wiring (TDD): call both hooks; `homepageUrl` from wizard scratch (re-introduce `useWizardState` for this single read — confirm nothing else needed); pass `pendingContent={<BuildFeed homepageUrl=… importStatus=… brandProfile=… productFacts=… starterEmails=… />}`. Feed never renders in `showEmptyState`; existing reveal tests stay green (wizard-shell + new-hook mocks added to all mock blocks as needed).
- [ ] Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/lib src/components/onboarding` then full `vitest run`; `pnpm turbo check-types --filter=@ai-revenue-manager/web`; build.
- [ ] Commit: `feat(web): live build feed replaces the reveal pending pulse`

## Self-Review Notes
- Spec backend §→T1; hooks/feed/slot/wiring §1–3→T2; failure paths: feed absent in empty/failed states (T2 wiring test), brand-never-arrives just stays in-flight (no special code).
- Type consistency: BuildFeed props use existing exported types (`ImportStatus`, `BrandProfile`, `ProductFacts`, `StarterEmail`).
