# Wizard Collapse — URL → Reveal → Mission Control

**Date:** 2026-06-07
**Status:** Approved direction (sell-first design §"Full collapse", deferred until prerequisites shipped — all now live: spotlight reveal, Mission Control + Go-live strip, async import, fast DAG, build feed)
**Problem:** Onboarding still has 7 wizard steps. Decided destination: two steps — enter URL, watch the reveal — then the founder lands in Mission Control where the Go-live strip drives activation. Everything else becomes an in-app surface.

## Decision summary

| Old step | Fate | Home (all already exist) |
|---|---|---|
| 1 Project | Trimmed to URL-first | — |
| 2 Preview (reveal) | Becomes the FINAL step; Continue → dashboard | — |
| 3 Knowledge | Removed from flow | Settings → Knowledge section |
| 4 Email domain | Removed | Settings → Domain section (Go-live strip links there) |
| 5 Connect | Removed | Settings → Developers + Go-live strip 'connect' step |
| 6 Review (key actions) | Removed | Settings → Trigger rules; lifecycle has a zero-key-actions fallback (`lifecycle.service.ts` activation heuristic), so drafts/funnel work without it |
| 7 Import users | Removed | `/projects/import` (existing dedicated route) |

No new backend endpoints. One backend semantic change (completion threshold) + one comment update.

## Frontend

### 1. Step 1 trim (`step-1-project.tsx`)

- Single visible required field: **homepage URL**. Headline copy shifts to "What do you sell?" framing.
- **Project name auto-derived** from the URL host (strip scheme/www, drop TLD, capitalize: `vibereception.com` → "Vibereception"); shown as a small pre-filled, editable secondary input (NOT removed — auto-filled). Updates live as the URL is typed until the founder edits it manually (then stop auto-syncing).
- Timezone: already auto-detected; the visible selector moves behind a collapsed "Advanced" disclosure or is removed from this screen entirely (it remains editable in Settings) — implementer keeps whichever is less code; spec preference: remove from this screen.
- Skip-import path ("no website") stays: name becomes required in that path (no URL to derive from).
- Submit behavior unchanged (create project → `startAutoImport` → navigate `/onboarding/reveal`); `advanceOnboarding(1)` unchanged.
- The create-project API contract is untouched — the frontend always sends a non-empty derived or typed name.

### 2. Reveal becomes final (`reveal-step.tsx`, `_wizard-shell.tsx`)

- `STEPS` in `_wizard-shell.tsx` shrinks to 2 entries (Project, Preview); `StepDots` shows 2 (`current={2} total={2}` on the reveal — update the reveal's hardcoded `total={7}`).
- Reveal's Continue button: label becomes **"Go to your dashboard"**; onClick → `advanceOnboarding(projectId, 2)` then `navigate('/projects/dashboard')`. (Advance call via the existing `use-wizard-state` `setStep`/advance helper — read how step routes call it today and reuse.)
- Back link to Project stays.

### 3. Retired routes (`app.tsx`)

`/onboarding/kb`, `/onboarding/email-domain`, `/onboarding/connect`, `/onboarding/review`, `/onboarding/import` → `<Navigate to="/projects/dashboard" replace />`. Route elements for steps 2–6 are removed from the router; the step route FILES are deleted along with their tests, EXCEPT any components they host that Settings/import reuse (verify with grep before deleting each file — the investigation found Settings has its own copies/extractions; confirm per file: `step-2-kb`, `step-3-email-domain` + its three screens, `step-4-connect`, `step-5-review`, `step-6-import`). If a screen/component is welded into a step file but reused elsewhere, extract instead of delete. If NOT reused anywhere, delete.

### 4. Resume + completion logic (`projects/index.tsx`, `use-wizard-state.ts`)

New `onboardingCompletedStep` semantics: `0` = no step done, `1` = project created (resume at reveal), `≥2` = onboarding complete.

- `isWizardIncompleteForProject`: `step < 2` (was `< 5`). Legacy mid-wizard projects (2–4 under the old scale) now count as complete and land on the dashboard, where the Go-live strip picks them up — strictly better than dropping them into a deleted step.
- `resumeStepPathForProject`: `0 → /onboarding/project`, `1 → /onboarding/reveal`, `≥2 → dashboard`.
- `use-wizard-state`: no structural change; scratch fields for retired steps (`uploadedFiles`, etc.) stay (used by surviving code or harmlessly idle — implementer greps and removes truly dead fields).

### 5. Prisma comment (`schema.prisma`)

Update the `onboardingCompletedStep` doc comment to the new 0/1/≥2 semantics. No migration (values are compatible).

## Backend

None beyond the comment. `advanceOnboarding` already clamps monotonically; the reveal calling `advance(2)` is within the existing contract. Retired step endpoints (product-facts PATCH, email-domain, api-keys, key-actions, CSV import) all remain — they serve the Settings/import surfaces.

## Out of scope

- New Go-live strip panels/modals (it already links the founder to the right surfaces; panel embedding is a later refinement).
- Key-action AI-suggestion flow relocation (Settings keeps manual editing; suggestion UX revisit later).
- Deleting retired-step API endpoints (they serve Settings).
- Mobile/responsive changes beyond what the trimmed step-1 inherits.

## Failure paths

- Stale bookmark/deep-link to a retired step → silent redirect to dashboard.
- Founder closes the tab on the reveal (step stays 1) → next login resumes at `/onboarding/reveal`; emails/import state all persist server-side.
- Import failed on reveal → existing failed empty state; Continue still goes to the dashboard (never blocks).
- Legacy project at old step 2–4 → treated complete; Go-live strip surfaces remaining activation (connect/domain) as designed.

## Testing

- step-1: name auto-derivation (URL typed → name fills; manual edit stops syncing; skip-path requires name); timezone removed from screen; submit flow tests updated.
- wizard-shell: 2-step STEPS, pathnameToStep for retired paths.
- reveal: Continue → advance(2) + navigate dashboard; StepDots 2/2.
- routing: retired paths redirect to dashboard (router test or route-config assertion).
- projects/index: resume mapping for 0/1/≥2 incl. legacy values 3–6 → dashboard.
- Full web suite + typecheck + build; api suites untouched (assert no api changes beyond the schema comment).
