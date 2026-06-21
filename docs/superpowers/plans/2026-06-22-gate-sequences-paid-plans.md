# Gate Sequences Behind Paid Plans (Cohort for Trials) — Plan

> subagent-driven. Decision: multi-step **Sequences** are a paid feature. **Trial** projects skip sequence enrollment and fall through to the **cohort** draft path (cheap: one body + per-recipient openers). This closes the trial COGS leak (sequences are per-user by design → ~857 Claude generations for one trial user).

**Context:** `Project.plan` is the gate source (the throttle already uses it: `PLAN_HOURLY_SEND_BUDGET[plan]`). Plans: `trial` (free) | `startup`/`growing`/`scale`/`enterprise` (paid). The trigger router (`trigger-rules.processor.ts` ~line 222) enrolls survivors into a Sequence when the rule has one attached — BEFORE the cohort branch — and sequences are per-user by design. Gating that enrollment for trials makes trials use cohort.

**Branch:** `feat/gate-sequences-paid`. TDD. api tests TZ=UTC. Conventions: no `any`, no floating promises, Conventional Commits lowercase, NO AI attribution.

---

## Task 1 — Plan capability in shared

**Files:** `packages/shared/src/...` (where `PLAN_HOURLY_SEND_BUDGET` + `Plan` live — grep), `packages/shared/src/index.ts`, + spec.
- [ ] Add `planAllowsSequences(plan: Plan): boolean` (and/or a `PLAN_FEATURES: Record<Plan, { sequences: boolean }>` map) co-located with `PLAN_HOURLY_SEND_BUDGET`. `trial → false`; `startup/growing/scale/enterprise → true`. Export it from the package index.
- [ ] Test: trial false, each paid plan true. Commit `feat(shared): planAllowsSequences capability (sequences are paid-only)`.

## Task 2 — Gate enrollment in the trigger router

**File:** `services/api/src/modules/ai-engine/trigger-engine/trigger-rules.processor.ts` (+ spec).
- [ ] Load `plan` for the project. The router already does `prisma.project.findUnique({ where:{id:projectId}, select:{ id,name,timezone,homepageUrl, setting:{...} } })` (the `projectForCohort` query) — add `plan: true` to that select.
- [ ] In the survivor loop, the sequence branch currently: `const sequence = sequencesByRuleConfigId.get(...); if (sequence) { enroll; continue; }`. Change to only take the sequence path when sequences are allowed: `if (sequence && planAllowsSequences(plan)) { enroll; continue; }`. When a sequence exists but the plan is trial, DO NOT enroll and DO NOT `continue` — fall through so the existing cohort/per-user routing handles the survivor (trial + `cohort_with_opener`/`cohort_only` → cohort; otherwise per-user single draft). Add a one-line log when a sequence is skipped due to plan.
- [ ] Tests: (a) paid plan + rule with sequence → `enroll` called (unchanged); (b) trial plan + rule with sequence + `cohort_with_opener` → NOT enrolled, deferred to cohort (assert `cohortOrchestrator.processBatch` gets the user, `enrolment.enroll` NOT called); (c) trial + no sequence → unchanged cohort path.
- [ ] `cd services/api && pnpm exec jest src/modules/ai-engine/trigger-engine` green. Commit `feat(api): gate sequence enrollment behind paid plans — trials use cohort`.

## Task 3 — Lock the Sequences UI for trial projects

**Files:** `apps/web/src/routes/projects/sequences.tsx` (+ test); whatever exposes the project plan to the web (check if `plan` is on the project payload the web already fetches; if not, surface it).
- [ ] When the active project's plan is `trial`, render the Sequences page in a locked state: an upgrade banner ("Sequences are a paid feature — trials send via cohort. Upgrade to build multi-step sequences.") and disable create/enable controls (keep existing sequences visible read-only). For paid plans, unchanged.
- [ ] If `plan` isn't already in the web's project data, add it (mirror how other project fields reach the web).
- [ ] Tests: trial → locked/upgrade UI, controls disabled; paid → normal. Commit `feat(web): lock sequences behind paid plans on trial projects`.

## Task 4 — Verify + deploy
- [ ] Full api + web suites + typecheck/lint/build green; review the diff (trial falls through to cohort, not silently skipped; paid unchanged; no FAIL-CLOSED/throttle regressions).
- [ ] Merge → push → deploy.

## Notes / out of scope
- The gate prevents NEW trial enrollments. EXISTING active enrollments (e.g. VibeSEO's 816) keep running until cancelled — that's an operational decision (pending user confirmation), handled separately, not in this code change.
- "Paid" = `Project.plan !== 'trial'` via `planAllowsSequences`. If a finer per-tier sequence policy is wanted later (e.g. sequences only on `growing`+), it's a one-line change in the shared map.
