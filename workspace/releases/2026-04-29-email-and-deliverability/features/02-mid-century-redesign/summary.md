# Summary — feature 02-mid-century-redesign

**Feature:** Mid-Century Modern visual redesign — full founder-facing app
**Release:** 2026-04-29-email-and-deliverability
**Completed:** 2026-05-01T12:25:00Z
**Branch (now merged):** feature/02-mid-century-redesign → main (merge commit `10031f7`)
**Source mockup:** `apps/web/public/mockups/17-mid-century-modern.html`

## Goal

Implement the Mid-Century Modern mockup across the entire founder-facing
web app: shared design tokens, refreshed component library, and every
founder-facing route (auth, all 8 onboarding steps, projects/index,
queue, replies, reply-detail, users, analytics, settings, plus the
dashboard shell + nav). Keep the warm conversational headline voice
from the mockup; drop the 1957 atomic-age framing in favor of live data.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | tokens-and-fonts (Tailwind config, globals.css, fonts) | `d0a1084` |
| 2 | ui-primitives-and-shell (Button/Pill/Card + 8 new primitives + 3 icon components + dashboard shell) | `2ea551e` |
| 3 | onboarding-flow (8 steps + wizard shell + StepDots, tests updated) | `60803ae` |
| 4 | projects-pages (index hero + queue/replies/reply-detail/users/analytics/settings, hero-art component) | `7438610` |
| 5 | auth-misc-and-tests (login/register/google-callback/unsubscribe + suite green) | `80f55c2` |

## Success criteria — all passed

1. ✅ Design tokens defined in `apps/web/tailwind.config.ts` and
   `apps/web/src/styles/globals.css`; all redesigned pages consume
   them via Tailwind utilities (only legitimate hex literals remain
   in SVG icon files where Tailwind classes don't apply).
2. ✅ `apps/web/src/components/ui/` has updated Button (8 variants
   incl. orange/primary/destructive/ghost), Pill (4 status variants),
   Card (4 variants); new primitives Eyebrow, SectionHead, StatBlock,
   FreqCard, DnsRow, DraftRow, ToneCard, EmptyCard; new icons AtomMark,
   BirdMark, Starburst, BgOrnament.
3. ✅ All 19 founder-facing routes render in the mid-century language
   (Fraunces serif headings with optional-axis variation, DM Sans body,
   DM Mono data labels, paper-grain background, charcoal 1.5px borders,
   pill-shaped buttons).
4. ✅ Period-flavor copy ("Atomic Suite · 1957", "MCMLVII", "14 May 1957",
   "Coffee?") removed from `src/`; conversational voice ("Six drafts
   waiting on your nod.", "Pick your tempo.", "Mail from your own
   letterhead.") retained.
5. ✅ `pnpm --filter web lint` exit 0; `pnpm --filter web check-types`
   exit 0; `pnpm --filter web test` 244/244 across 36 files.
6. ✅ All file changes confined to `apps/web/` and `workspace/`. No
   `services/api`, no `packages/shared`, no Prisma schema changes.

## Files changed

- 56 files touched between branch_point `627752b` and merge tip `80f55c2`.
- 13 new component files (8 ui primitives + 4 icons + 1 marketing/hero-art).
- 5 commits authored by execute teammates, plus the plan + bookkeeping
  commits.

## Verification artifact

See `verification.md` in this directory for the full criterion-by-criterion
audit performed by the verify agent.

## Stash note

A `git stash` was taken on main before merge, named
`pre-mid-century-merge: tunnel vite config + onboarding test/source
edits + api/shared/justfile WIP`. It contains the founder's pre-existing
in-progress work — most importantly the `apps/web/vite.config.ts`
tunnel/proxy/allowedHosts setup that the redesign branch did NOT have.
Pop and reconcile manually:

```bash
git stash pop
# then resolve any conflicts; the vite.config tunnel/proxy block is
# the load-bearing part — if you keep one set of edits, keep that.
```
