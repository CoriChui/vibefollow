# Reveal Build Feed — the wait becomes a live demo

**Date:** 2026-06-07
**Status:** Approved by founder (option B: live build feed + welcome-first generation)
**Problem:** After the fast-DAG work the pipeline takes ~14 s, but the founder stares at a pulsing "Reading your site… / Writing your email…" line the whole time — 15 seconds of perceived nothing.

## Decision

Replace the pane's pending pulse with a **live build feed**: a staged checklist whose lines check off as the real artifacts land, showing the artifacts themselves (palette swatches, tone words, extracted product name). Plus **welcome-first generation** on the backend so the first readable email appears ~3 s sooner. Measured signal times (local walk 2026-06-07): brand profile ~3 s, product facts / `ready` ~7 s, first email ~10–11 s (welcome-first), all three ~14 s.

All feed signals come from EXISTING endpoints — `GET /import-status`, `GET /brand-profile`, `GET /product-facts`, `GET /starter-emails`. No new backend endpoints.

## Backend change (one)

### Welcome-first starter generation

`StarterEmailService.generateAll()` currently runs all three moments in one `Promise.all`. Change to: generate `welcome` first (await it alone), then the remaining two moments in `Promise.all`. The upsert-all-rows-to-pending step at the top and the per-moment double-catch fallback guarantees are unchanged. Net: welcome's row flips `ready` ~3–4 s before the others; total wall-clock for all three grows by roughly one Haiku call (~3 s) — acceptable, first-content-time is what the founder feels (the reveal auto-selects the first ready moment, which is welcome, MOMENT_ORDER[0]).

Spec: ordering test — welcome's generation completes (row flips ready) before the other two begin (deferred-promise or call-order assertion); existing idempotency/fallback tests unchanged.

## Frontend

### 1. New hooks (poll-until-present, modeled on `useImportStatus`)

- `useBrandProfileOnce(projectId)` — polls `getBrandProfile` every 2 s while `active === null`; stops once `active` is non-null. (Check `getBrandProfile`'s no-profile behavior — it returns `{ active: null }`, not 404; confirm in client/controller and handle whichever it is.)
- `useProductFactsOnce(projectId)` — polls `fetchProductFacts` (existing client fn, returns null on 404) every 2 s while null; stops once present. Also stops polling when import status is `failed`/`none` (passed in as an argument or read internally — implementer's choice, but no infinite polling on the failure path).

Both live in `apps/web/src/lib/hooks/` next to `import-status.ts`, with query keys added to `query-keys.ts`.

### 2. `BuildFeed` component (`apps/web/src/components/onboarding/build-feed.tsx`)

Props: `{ homepageUrl: string | null; importStatus: ImportStatus['status']; brandProfile: BrandProfile | null; productFacts: ProductFacts | null; starterEmails: StarterEmail[] }` — pure presentational; all polling stays in `reveal-step`.

Four feed lines, each independently in one of two visual states (in-flight: spinner/pulsing dot + present-tense label; done: ✓ + past-tense label + artifact preview). Lines tick independently as data lands (brand may finish before reading — that's honest):

1. **Reading `<domain>`** (domain from `homepageUrl`, scheme stripped; fall back to "your site") — done when `importStatus === 'ready'` OR `productFacts` present.
2. **Learning your brand** — done when `brandProfile` present. Artifact: 4 palette swatches (primary/secondary/accent/neutral as small rounded squares with the actual hex as background) + up to 3 `voiceTokens.tone` words as text ("friendly · direct · warm").
3. **Reading your product** — done when `productFacts` present. Artifact: `product_name` + counts line ("8 features · 1 plan" — singular/plural handled).
4. **Writing your emails** — shows "n of 3 ready" derived from `starterEmails` rows with `status === 'ready'`; done when all 3 ready. (In practice the feed is replaced by the real email pane once the displayed moment is ready — this line mostly shows 0→1.)

Styling: project tokens (font-mono labels, charcoal/cream, rounded-chip), consistent with the pane it lives inside. No new dependencies, no Radix.

### 3. Reveal wiring

`StarterEmailPane` gains an optional `pendingContent?: ReactNode`. When provided AND the pane is in the pending branch, render it instead of the `pendingLabel` pulse (keep `pendingLabel` as fallback when `pendingContent` is absent — other states unchanged).

`reveal-step.tsx` calls the two new hooks plus existing ones and passes `pendingContent={<BuildFeed …/>}`. `homepageUrl` comes from the wizard scratch (`useWizardState` — note it was removed from reveal-step earlier; re-introduce ONLY for the scratch.homepageUrl read, or thread it from route state — implementer picks the cheaper one; scratch is fine).

Empty/failed states unchanged: when `showEmptyState` is true the feed never renders. The stall timer is unchanged. Once the displayed moment's email is ready, the normal pane takes over (feed disappears naturally — pending branch no longer renders).

## Out of scope

- Typewriter/streaming animation of email content.
- Any new backend endpoint or status field.
- Mission Control / other pages.

## Failure paths

- Brand capture fails (no profile ever) → line 2 stays in-flight; emails still arrive via fallback content per existing guarantees → the feed disappears when the pane flips. If everything stalls, the existing 120 s stall → empty state applies.
- Import fails → existing failed empty state replaces the whole tabs+pane area (feed included).
- `getBrandProfile`/`fetchProductFacts` request errors → treat as not-yet-present (keep polling until the reveal's terminal states stop the surface; React Query retry defaults are fine).

## Testing

- Backend: welcome-first ordering test; all-three-still-generated; fallback guarantees untouched (existing tests).
- Hooks: poll-stops-when-present; facts hook stops on failed/none import.
- BuildFeed: line states for each combination (nothing yet → all in-flight; brand only → swatches+tones rendered with actual hexes; facts only → name+counts; n-of-3 counter; domain fallback).
- Reveal: pendingContent rendered in pending branch instead of pulse; feed not rendered in empty/failed states; existing 16 reveal tests stay green.
- Full web suite + typecheck + build; api suites for the starter ordering change.
