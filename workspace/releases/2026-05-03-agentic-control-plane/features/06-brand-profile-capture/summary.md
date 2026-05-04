# Summary — Feature 06: brand-profile-capture

## Goal

Capture the visual + voice DNA of the founder's landing page into a versioned `BrandProfile` row at first project activation. Three independent best-at-one-job sources: DOM extract for canonical hex/typography, Claude vision for prominence + vibe + image hints, Claude text for voice tone + 3 exemplar phrases. Founder can re-trigger from settings or override manually; AgentAction is emitted for every capture so the activity timeline shows what the AI did.

## Tasks completed

1. `brand-profile-module-and-dom-extract@b5d2232` — module skeleton; pure-regex DOM extractor (palette + typography + rawHexCount).
2. `vision-and-voice-passes-and-orchestrator@84aca3c` — vision-pass.ts (claude-haiku-4-5 forced tool-use), voice-pass.ts (120-char truncation), CostTracker ($0.02 hard cap), BrandProfileService.capture() with aggregate-max+1 versioning + transactional AgentAction emission, BrandProfileController (POST recapture, GET active+history), BrandCaptureProcessor (BullMQ), schema migration `20260504070000_brand_profile_versioning` (drops projectId @unique, adds capturedVersion / vibe / imageHints / triggeredBy, composite unique on (projectId, capturedVersion)).
3. `backfill-and-onboarding-hook@a27e933` — BrandProfileService.backfillAll() with 1/sec throttle and idempotency, OnApplicationBootstrap auto-run via `BRAND_PROFILE_BACKFILL_ON_BOOT`, CLI script `backfill:brand-profiles`, first-activation hook in OnboardingImportService.autoImport(), env wiring.
4. `settings-page-brand-profile-section@485caa2` — BrandProfileSection component (view/edit modes, 4 swatches, typography previews, voice samples, Re-scan poll), SwatchInput (hex validation), brand-profile-client.ts API helper, manual-override PATCH endpoint with deep-merge, Luxon-only date formatting.

## Success criteria results

All 8 success criteria passed verification (see verification.md). All 2 business rules enforced at the app-layer service.

## Pipeline metrics

- 35 files changed across `dcfa307..HEAD` (worktree feature/06-brand-profile-capture)
- ~4,600 lines added, ~74 lines removed
- 38 API tests + 11 web component tests, all green
- `pnpm check-types` + `pnpm lint` green across all 8 packages
- Phase 4 hook gate fired turbo lint + turbo check-types against full feature branch via `git commit --amend --no-edit`
- One Prisma migration shipped — must be applied via `pnpm --filter ./services/api prisma migrate deploy` (or `prisma migrate dev` on local) before the API can use the new BrandProfile shape.

## Notable decisions

- **No browser dependency.** The plan and feature constraint forbade Playwright; DOM extraction is pure regex on raw HTML. Vision quality on JS-rendered SPA hero sections is reduced; business_rule 2 (vision-derived palette fallback) covers this.
- **Schema versioning migration.** Feature 01 originally shipped `BrandProfile.projectId @unique` — this feature dropped that constraint, added `capturedVersion`, and inserts new rows on every recapture. Templates that pin a specific BrandProfile via `brandProfileId` remain functional.
- **Hero image cap.** The 500KB byte cap protects budget without adding `sharp` as a dependency.
- **Vibe enum.** Used snake_case `branded_card` (not `branded-card`) to match existing project enum convention.
- **AgentAction surface.** Every capture (auto, manual, chat) emits `surface='in_app_chat'`. Auto-captures use `actor='system'`, founder-triggered captures use `actor='founder'`.

## Pre-existing issues, not addressed

- The pre-existing test failures in `claude-extraction.client.spec.ts` and `homepage-pricing.fetcher.spec.ts` (missing `CONFIRMATION_HMAC_SECRET` in their test setup) are not caused by this feature and were left untouched.
