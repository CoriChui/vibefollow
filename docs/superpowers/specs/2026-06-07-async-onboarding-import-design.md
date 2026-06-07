# Async Onboarding Import — "Reading your site" off the blocking path

**Date:** 2026-06-07
**Status:** Approved by founder (option C + parallel-crawl win from option B)
**Problem evidence:** prod walk 2026-06-07 12:44 UTC, project `0bd3fd21` (`vibereception.com`): `POST /onboarding/auto-import` blocked for **33.8 s** (crawl + Sonnet extraction ~17 s, KB embedding ~3.5 s, founder-profile synthesis ~13 s — all inline in the HTTP request) while the founder stared at a frozen "Reading your site…" screen. The queued chain after it (brand capture → template pregenerate → starter emails) adds ~30–45 s before reveal previews appear.

## Decision

Make the import fully asynchronous. `POST /auto-import` enqueues a BullMQ job and returns 202 in under a second; the founder lands on the reveal step immediately, which becomes the single progress surface ("Reading your site…" → "Writing your email…" → emails appear). The inner-page crawl is parallelized (batches of 4) inside the job. No LLM model changes in this iteration.

Rejected alternatives: (A) only moving synthesis/embedding off the path — keeps a ~17 s frozen button; (B) A + Haiku extraction — model swap needs quality validation, deferred.

## Backend

### 1. `OnboardingImport` status model (Prisma + migration)

```prisma
model OnboardingImport {
  id           String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  projectId    String   @unique @map("project_id") @db.Uuid
  status       String   @default("queued") // 'queued' | 'running' | 'ready' | 'failed'
  homepageUrl  String   @map("homepage_url")
  errorMessage String?  @map("error_message")
  createdAt    DateTime @default(now()) @map("created_at") @db.Timestamptz
  updatedAt    DateTime @updatedAt @map("updated_at") @db.Timestamptz

  project Project @relation(fields: [projectId], references: [id], onDelete: Cascade)

  @@map("onboarding_imports")
}
```

Migration hand-authored under `services/api/prisma/migrations/` (same approach as `20260606_onboarding_starter_email`), applied with `prisma migrate resolve --applied` workflow used previously. Any migration touching `knowledge_chunks` is out of scope — this one doesn't.

### 2. Queue + processor

- New `QueueName.OnboardingImport = 'onboarding-import'` in `services/api/src/modules/queues/queue-names.js` registry, registered wherever the existing queues (brand-capture, onboarding-starter-email) are registered.
- New `onboarding-import.processor.ts` in the onboarding-import module, modeled on `starter-email.processor.ts` (`@Processor(QueueName.OnboardingImport, { concurrency: 2 })`, `WorkerHost`). Job name constant `ONBOARDING_IMPORT_JOB_NAME = 'onboarding-auto-import'`. Payload `{ projectId: string; homepageUrl: string; founderId: string }`.
- Processor flow: set status `running` → `await service.autoImport(projectId, homepageUrl, founderId)` (internals unchanged: fetch/crawl, extraction, ProductFacts upsert, KB seeding, founder synthesis, brand-capture enqueue) → set status `ready`. On throw: set status `failed` with a founder-readable `errorMessage` (the thrown error's message, e.g. "URL returned HTTP 404"), swallow (no BullMQ retry storms — `attempts: 1`).
- The status write on failure must never itself throw the job into a retry loop (wrap in try/catch + log).

### 3. Controller changes (`onboarding-import.controller.ts`)

- `POST /auto-import` becomes enqueue-and-return:
  - `getOwned` guard unchanged.
  - If an `OnboardingImport` row exists with status `queued`/`running` AND is younger than `STALE_IMPORT_MS` (10 min) → do NOT enqueue again; return current status (idempotent double-submit). A stale `queued`/`running` row means the job was lost (worker crash, redis flush) and a resubmit re-enqueues over it.
  - Otherwise upsert the row to `{ status: 'queued', homepageUrl, errorMessage: null }` and enqueue. Re-submission after `failed` or `ready` re-runs the import (URL may have been corrected; `autoImport` is already upsert-safe end to end — note: KB sources from a previous URL accumulate, no cleanup in MVP).
  - Enqueue uses `jobId: projectId` + `removeOnComplete: true` + `removeOnFail: true` so concurrent double-POSTs cannot create duplicate jobs (and finished jobIds don't linger to swallow future re-imports).
  - If `queue.add()` itself fails (redis down), the row is flipped to `failed` ("Could not start the import — please try again.") and the error rethrown — the POST 500s and a resubmit takes the failed→re-enqueue path. No permanently stuck `queued` rows.
  - Response: HTTP 202, `{ data: { status: 'queued' | 'running' } }`. The extraction payload is no longer returned (breaking change for the SPA — handled in Frontend §3; no other consumers: verified the wizard is the only `autoImportProductFacts` caller).
- New `GET /import-status`: `{ data: { status: 'none' | 'queued' | 'running' | 'ready' | 'failed', errorMessage?: string } }`. `none` when no row exists (skip-import path). 200 always.
- `GET /product-facts` and `PATCH /product-facts` unchanged.

### 4. Parallel crawl (`services/api/src/modules/knowledge-base/extractors/site-crawler.ts`)

The inner-page loop (currently strictly serial `for…await`) changes to batched concurrency:

- Process `ranked` candidates in batches of 4 (`CRAWL_CONCURRENCY = 4`): `Promise.all` over the batch with each fetch's existing per-URL try/catch (failed/thin pages skipped exactly as today).
- Budget semantics: `maxPages` and `maxTotalBytes` are checked **between batches** (a batch may overshoot by up to 3 pages / their bytes; assembly slices to `maxPages` and stops accumulating past the byte budget so the returned set still respects both caps).
- SSRF guard, timeouts, thin-page filter (<200 bytes), and markitdown client untouched.

### 5. Out of scope (backend)

- LLM model changes (Sonnet extraction stays).
- Template-pregenerate concurrency, brand-capture internals, starter-email generation (already parallel).
- BullMQ retry/backoff tuning beyond `attempts: 1` for this queue.

## Frontend

### 1. `onboarding-client.ts`

- `autoImportProductFacts` → renamed/replaced by `startAutoImport(projectId, homepageUrl): Promise<{ status: string }>` (POST, parses the 202 envelope).
- New `fetchImportStatus(projectId): Promise<ImportStatus>` where `type ImportStatus = { status: 'none' | 'queued' | 'running' | 'ready' | 'failed'; errorMessage?: string }`.
- `fetchProductFacts` unchanged.

### 2. New hook `useImportStatus` (in `apps/web/src/lib/hooks/starter-emails.ts` or sibling file `import-status.ts`)

React Query, modeled on `useStarterEmails`: poll every 2 s while status is `queued`/`running`; stop polling on `ready`/`failed`/`none`. Disabled when projectId is null.

### 3. Step 1 (`apps/web/src/routes/onboarding/step-1-project.tsx`)

- `handleSubmit`: after `ensureProjectId()`, call `startAutoImport(...)` (fast), `patchScratch({ homepageUrl })` (NO `productFacts` — it doesn't exist yet), navigate to `/onboarding/reveal`. If the POST itself rejects (network/4xx), show the existing inline error and stay (the `importFailed`/"Continue anyway" second-submit branch survives for that case).
- Delete the `phase === 'crawling'` full-screen state, the caption-rotation strings/interval, and `setPhase('crawling')` — the submit is now sub-second. Keep a plain `submitting` disabled state on the button.
- `handleSkipImport` unchanged.

### 4. Reveal step (`apps/web/src/components/onboarding/reveal-step.tsx`)

Gating switches from `scratch.productFacts` to the live status (`useImportStatus`):

| Condition (no starter-email rows) | Surface |
|---|---|
| status `queued`/`running` | tabs + pane, pane copy **"Reading your site…"** (stage-aware; flips to "Writing your email…" once import is `ready`/rows exist) |
| status `ready` (warm-up gap before rows appear) | tabs + writing pane (existing behavior) |

The existing 120 s stall timeout applies to ANY no-rows state (`queued`/`running`/`ready`) — after 120 s the "taking longer than usual" copy shows, which also covers a job lost to an API restart (status stuck `running`).

| status `failed` | existing "couldn't read your site" empty state + show `errorMessage`; back link → step 1 with URL prefilled to retry |
| status `none` (import skipped) | existing "add knowledge docs on the next step" empty state |
| rows exist | normal spotlight (tabs auto-select first ready, pin on click — unchanged) |

`importSucceeded`/`state.scratch.productFacts` logic is removed from the component. `useWizardState` stays only if still needed for other fields.

### 5. Product-facts hydration on later steps

The facts-editing surface already falls back to `GET /product-facts` when scratch is empty (`fetchProductFacts` recovery path). One task verifies this works when scratch NEVER had `productFacts` (the new normal) and wires the fallback if any step still assumes scratch-first-with-data.

### 6. Out of scope (frontend)

- Wizard-step collapse, Mission Control, guidance layer.
- Visual redesign of the reveal beyond the stage-aware pane copy.

## Failure paths

- Homepage unreachable / 4xx / SSRF-blocked → job `failed` with message → reveal failure state with back link; resubmitting from step 1 re-enqueues.
- API restart mid-job → job is lost: status stuck `running` — the reveal's existing 120 s stall timeout surfaces the "taking longer than usual" copy, and resubmitting from step 1 re-enqueues over it once the row is older than `STALE_IMPORT_MS` (10 min). No watchdog beyond that in this iteration.
- Redis down at enqueue time → POST fails → step 1 inline error (same as today's import failure UX).

## Testing

- **Backend:** processor spec (status transitions incl. failure-path write, autoImport called with payload args); controller spec (202 + queued, idempotent double-submit returns existing status without second enqueue, re-enqueue after failed, import-status endpoint incl. `none`); site-crawler spec extended for batched concurrency (order-independent assembly, caps still honored, one batch member failing doesn't kill the batch); existing `onboarding-import.e2e-spec.ts` updated to the 202 contract.
- **Frontend:** onboarding-client tests for the two new functions; `useImportStatus` polling stop conditions; step-1 tests updated (no crawling phase, navigates immediately, POST-failure stays with error); reveal tests for the five gating rows in the table above.
- All web + api unit tests, typecheck, build green before ship. (Known pre-existing api integration-test failures in draft-orchestrator/send-orchestrator are not regressions — verified on baseline previously.)
