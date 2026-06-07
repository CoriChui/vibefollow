# Wizard Collapse Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Onboarding becomes two steps — URL-first project creation → reveal → dashboard. Five wizard steps retire to existing in-app surfaces.

**Architecture:** Frontend-only (plus one Prisma doc comment). Step-1 trimmed with name auto-derivation; reveal becomes terminal (`advance(2)` + navigate dashboard); retired routes redirect; resume/completion logic keyed on the new 0/1/≥2 semantics.

**Spec:** `docs/superpowers/specs/2026-06-07-wizard-collapse-design.md` (every implementer reads it first)

**Conventions:** branch `feat/wizard-collapse`; web tests `pnpm --filter @ai-revenue-manager/web exec vitest run <path>`; Conventional Commits, no AI attribution; hooks run.

---

### Task 1: Step-1 trim — URL-first with name auto-derivation

**Files:** `apps/web/src/routes/onboarding/step-1-project.tsx` (+ test)

- [ ] TDD. New behaviors: (a) typing a URL auto-fills the name input with the derived name (host minus scheme/`www.`/TLD, first letter capitalized: `https://www.vibereception.com/` → "Vibereception"; multi-label hosts use the registrable label: `app.foo.io` → "Foo"); (b) once the founder edits the name manually, URL changes stop overwriting it; (c) the skip-import (no website) path requires a typed name; (d) the timezone selector is REMOVED from the screen — `resolveBrowserTimezone()` still feeds project creation silently (Settings remains the edit surface); (e) headline copy: lead with the URL question (e.g. "What do you sell?" eyebrow/headline per the existing type hierarchy — keep the visual structure, change the words); (f) submit flow (create → startAutoImport → navigate reveal → advance(1)) unchanged.
- [ ] Derivation helper: small exported pure function in the route file (or `lib/` if a util home fits better) with its own test cases incl. `www.` strip, multi-label hosts, IP/garbage input → fallback to raw host, empty URL → ''.
- [ ] Run step-1 tests + `vitest run src/routes/onboarding`; commit `feat(web): url-first project step with auto-derived name`.

### Task 2: Two-step shell, terminal reveal, retired-route redirects

**Files:** `apps/web/src/routes/onboarding/_wizard-shell.tsx` (+ any shell test), `apps/web/src/components/onboarding/reveal-step.tsx` (+ test), `apps/web/src/app.tsx`

- [ ] TDD. `_wizard-shell.tsx`: `STEPS` → 2 entries (Project `/onboarding/project`, Preview `/onboarding/reveal`); `pathnameToStep` returns 0 for retired paths (they redirect anyway).
- [ ] `reveal-step.tsx`: `StepDots current={2} total={2}`; Continue → label "Go to your dashboard", onClick advances the server step to 2 then navigates `/projects/dashboard`. READ `use-wizard-state.ts` first for the advance helper the other steps use (`setStep`/`advanceOnboarding`) and reuse it exactly (it's idempotent/monotonic server-side). Update reveal tests (StepDots assertion 2/2; continue-button test asserts navigate target + advance call — mock the helper the same way other step tests do).
- [ ] `app.tsx`: replace the five retired child routes with `<Navigate to="/projects/dashboard" replace />` and remove the now-unused step imports. Add/extend a routing test if a precedent exists (check for app/router tests); otherwise assert via a small redirect test rendering the router with a retired path (memory router + route config — follow any existing pattern; if none exists and it would require new harness >50 lines, note it and rely on the projects/index tests in Task 3).
- [ ] Run reveal + onboarding tests; commit `feat(web): two-step wizard — reveal is terminal, retired steps redirect`.

### Task 3: Resume/completion semantics, dead-file cleanup, comment, full verification

**Files:** `apps/web/src/routes/projects/index.tsx` (+ test), `apps/web/src/lib/use-wizard-state.ts` (+ test if exists), retired step files (delete/extract per reuse audit), `services/api/prisma/schema.prisma` (comment only)

- [ ] TDD on `projects/index.tsx`: `isWizardIncompleteForProject` → `step < 2`; `resumeStepPathForProject` → `{0: '/onboarding/project', 1: '/onboarding/reveal'}`, ≥2 → dashboard. Test legacy values 3–6 → dashboard explicitly.
- [ ] Reuse audit then delete: for EACH of `step-2-kb.tsx`, `step-3-email-domain.tsx` (+ `step-3/screen-*.tsx`), `step-4-connect.tsx`, `step-5-review.tsx`, `step-6-import.tsx` and their tests — `grep -rn "<ComponentName>\|from './step-X" apps/web/src` for every component/helper they export or host. Reused elsewhere (e.g. `EventVerificationPanel` lives in components/, `extractDefaultDomain` helper) → keep the shared piece (extract to its own file if currently welded into the step file), delete the route file. Not reused → delete file + test. Report the audit table (file → deleted/extracted-what) in your completion report.
- [ ] `use-wizard-state.ts`: grep each scratch field for remaining readers after the deletions; remove truly dead fields (e.g. `uploadedFiles` if only step-2/6 read them) + their test references. Do NOT remove fields read by surviving code (homepageUrl — reveal/build-feed reads it; productFacts — step-2-kb replacement is Settings, but the wizard-scratch hydration write in step-1 was already removed earlier… grep, don't assume).
- [ ] `schema.prisma`: update the `onboardingCompletedStep` doc comment to: 0 = project not created/step-1 incomplete, 1 = project created (resume at reveal), >=2 = onboarding complete (legacy wizard wrote up to 6). No migration. Run `cd services/api && pnpm prisma validate` (generate not needed for a comment, but run it anyway for safety: `pnpm prisma generate`).
- [ ] Full verification: `pnpm --filter @ai-revenue-manager/web exec vitest run` + `pnpm turbo check-types` + `pnpm turbo build --filter=@ai-revenue-manager/web --filter=@ai-revenue-manager/api` (paste outputs).
- [ ] Commit `feat(web): collapse onboarding — resume semantics, retired step removal`.

## Self-Review Notes
- Spec §1→T1, §2/§3→T2, §4/§5→T3. Failure paths: stale deep-links (T2 redirects), resume-at-reveal (T3 mapping), legacy ≥2 (T3 explicit test).
- The reuse audit is the risk center — deletion without the grep audit is the one forbidden shortcut.
