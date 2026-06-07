# Async Onboarding Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `POST /onboarding/auto-import` returns 202 in <1 s; the import (crawl → extraction → KB → synthesis → brand-capture enqueue) runs as a BullMQ job with a polled status row; the reveal step becomes the progress surface; inner-page crawl runs 4-wide.

**Architecture:** New `OnboardingImport` status table + `onboarding-import` queue. The processor wraps the EXISTING `OnboardingImportService.autoImport()` (internals untouched) with `running → ready/failed` status writes. Frontend: step 1 fire-and-navigate; new `useImportStatus` poll hook; reveal gating keyed on live status instead of wizard scratch.

**Tech Stack:** NestJS 11 + BullMQ (`@nestjs/bullmq` `@Processor`/`WorkerHost`), Prisma 6 (hand-authored SQL migration), React Query v5 polling, Vitest/Jest.

**Spec:** `docs/superpowers/specs/2026-06-07-async-onboarding-import-design.md`

**Conventions for every task:**
- Repo root: `/Users/konstantintsoy/Desktop/web/ai-followups`. Branch: `feat/async-onboarding-import` (controller creates it).
- API tests: `pnpm --filter @ai-revenue-manager/api exec jest <path-or-pattern>` (check the package name in `services/api/package.json` first; if it differs use that). Web tests: `pnpm --filter @ai-revenue-manager/web exec vitest run <path>`.
- Conventional Commits, lowercase subjects, NO Co-Authored-By/AI attribution. Let husky hooks run.
- Dev Postgres: docker compose service `postgres`, host port 51364, user `ai_revenue_manager`, db `ai_revenue_manager_db` (password in `services/api/.env` DATABASE_URL).
- KNOWN pre-existing api integration-test failures (draft-orchestrator / draft-queue / send-orchestrator deadline-wiring, `this.prisma.draft.findMany is not a function`) — NOT yours; do not chase them.

---

### Task 1: Status model, migration, queue name

**Files:**
- Modify: `services/api/prisma/schema.prisma`
- Create: `services/api/prisma/migrations/20260607_onboarding_import_status/migration.sql`
- Modify: `services/api/src/queues/queue-names.ts`

- [ ] **Step 1: Add the Prisma model.** In `schema.prisma`, next to `OnboardingStarterEmail` (~line 1718), add:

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

And on the `Project` model add the back-relation field: `onboardingImport OnboardingImport?`

- [ ] **Step 2: Hand-author the migration** at `services/api/prisma/migrations/20260607_onboarding_import_status/migration.sql` (mirrors the conventions of `20260606_onboarding_starter_email`):

```sql
-- OnboardingImport — async auto-import status row polled by the onboarding reveal.
CREATE TABLE "onboarding_imports" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "homepage_url" TEXT NOT NULL,
  "error_message" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "onboarding_imports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "onboarding_imports_project_id_key"
  ON "onboarding_imports" ("project_id");
ALTER TABLE "onboarding_imports"
  ADD CONSTRAINT "onboarding_imports_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

- [ ] **Step 3: Apply + record.** Postgres must be running (`docker ps | grep postgres`; if not: `just up` from repo root). Then:

```bash
docker compose exec -T postgres psql -U ai_revenue_manager -d ai_revenue_manager_db \
  -f - < services/api/prisma/migrations/20260607_onboarding_import_status/migration.sql
cd services/api && pnpm prisma migrate resolve --applied 20260607_onboarding_import_status && pnpm prisma generate
```

If jest integration tests later fail with `relation "onboarding_imports" does not exist` against a SECOND database, find its DATABASE_URL in the jest setup (grep `services/api` for `DATABASE_URL` in test setup files) and apply the same SQL + `migrate resolve` there.

- [ ] **Step 4: Add the queue name.** In `services/api/src/queues/queue-names.ts` append to the enum (before the closing brace):

```ts
  /** Onboarding auto-import — crawls the founder's site, extracts product facts, seeds KB. Runs OnboardingImportService.autoImport off the HTTP path. */
  OnboardingImport = 'onboarding-import',
```

(Queues are registered globally from `ALL_QUEUES` in `queues.module.ts` — no other registration needed.)

- [ ] **Step 5: Verify + commit.**

```bash
cd services/api && pnpm prisma validate
pnpm turbo check-types --filter=@ai-revenue-manager/api
git add services/api/prisma services/api/src/queues/queue-names.ts
git commit -m "feat(api): onboarding import status model + queue name"
```

---

### Task 2: Processor, service enqueue/status, 202 controller, import-status endpoint

**Files:**
- Create: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.processor.ts`
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.service.ts`
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.controller.ts`
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.module.ts`
- Create: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.processor.spec.ts`
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.service.spec.ts`
- Modify: `services/api/src/modules/knowledge-base/onboarding-import/onboarding-import.e2e-spec.ts`

TDD: write/adjust the specs (Steps 1–2) before the implementation (Steps 3–6).

- [ ] **Step 1: Processor spec** (`onboarding-import.processor.spec.ts`) — mock `OnboardingImportService` and `PrismaService`. Cases:
  1. happy path: sets status `running` (prisma `onboardingImport.update` with `{ status: 'running', errorMessage: null }`), calls `service.autoImport(projectId, homepageUrl, founderId)` from job data, then sets status `ready`;
  2. autoImport throws `new Error('URL returned HTTP 404')` → status set to `failed` with `errorMessage: 'URL returned HTTP 404'`, and the processor does NOT rethrow (resolves);
  3. the failure-path status write itself rejecting → processor still resolves (logged, no throw).

- [ ] **Step 2: Service + controller spec updates.** In `onboarding-import.service.spec.ts` add a `startImport` describe (mock the queue via `{ add: jest.fn() }`):
  1. no existing row → upserts `{ status: 'queued', homepageUrl, errorMessage: null }`, enqueues job `onboarding-auto-import` with `{ projectId, homepageUrl, founderId }` and `{ attempts: 1 }`, returns `{ status: 'queued' }`;
  2. existing row `queued` or `running` → returns that status, does NOT enqueue, does NOT upsert;
  3. existing row `failed` (and separately `ready`) → re-upserts to `queued` and enqueues;
  4. `getImportStatus`: no row → `{ status: 'none' }`; row → `{ status, errorMessage }` (errorMessage only when non-null).
  In `onboarding-import.e2e-spec.ts`, update the auto-import assertions: POST now expects HTTP 202 with `body.data.status` in `['queued','running']` (no extraction payload), and add a `GET /import-status` round-trip (`none` before any import; `queued` after POST). Where the e2e previously awaited extraction results from POST, adapt or remove those assertions (read the file first; keep unrelated cases intact).

- [ ] **Step 3: Run the new/updated api specs to verify they fail**, e.g. `pnpm --filter @ai-revenue-manager/api exec jest onboarding-import --listTests` then run them.

- [ ] **Step 4: Processor implementation** — create `onboarding-import.processor.ts`:

```ts
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QueueName } from '../../../queues/queue-names.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { OnboardingImportService } from './onboarding-import.service.js';

export const ONBOARDING_IMPORT_JOB_NAME = 'onboarding-auto-import' as const;

export type OnboardingImportJob = {
  projectId: string;
  homepageUrl: string;
  founderId: string;
};

@Processor(QueueName.OnboardingImport, { concurrency: 2 })
export class OnboardingImportProcessor extends WorkerHost {
  private readonly logger = new Logger(OnboardingImportProcessor.name);

  constructor(
    private readonly service: OnboardingImportService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    const { projectId, homepageUrl, founderId } = job.data as OnboardingImportJob;
    await this.setStatus(projectId, 'running', null);
    try {
      await this.service.autoImport(projectId, homepageUrl, founderId);
      await this.setStatus(projectId, 'ready', null);
      this.logger.log({ projectId }, 'onboarding import completed');
    } catch (err) {
      // Founder-readable failure; never rethrow — the reveal surfaces the
      // message and a resubmit from step 1 re-enqueues over this row.
      const message = err instanceof Error ? err.message : String(err);
      await this.setStatus(projectId, 'failed', message);
      this.logger.warn({ projectId, err: message }, 'onboarding import failed');
    }
  }

  /** Status writes must never throw the job into a retry loop. */
  private async setStatus(
    projectId: string,
    status: 'running' | 'ready' | 'failed',
    errorMessage: string | null,
  ): Promise<void> {
    try {
      await this.prisma.onboardingImport.update({
        where: { projectId },
        data: { status, errorMessage },
      });
    } catch (err) {
      this.logger.error(
        { projectId, status, err: String(err) },
        'failed to write onboarding import status',
      );
    }
  }
}
```

- [ ] **Step 5: Service additions** — in `onboarding-import.service.ts`: inject the queue (`@InjectQueue(QueueName.OnboardingImport) private readonly importQueue: Queue` — imports: `InjectQueue` from `@nestjs/bullmq`, `Queue` from `bullmq`, `QueueName` from `../../../queues/queue-names.js`, `ONBOARDING_IMPORT_JOB_NAME` from the processor file) and add:

```ts
  /** Enqueue an async auto-import. Idempotent while a run is in flight. */
  async startImport(
    projectId: string,
    homepageUrl: string,
    founderId: string,
  ): Promise<{ status: string }> {
    const existing = await this.prisma.onboardingImport.findUnique({ where: { projectId } });
    if (existing && (existing.status === 'queued' || existing.status === 'running')) {
      return { status: existing.status };
    }
    await this.prisma.onboardingImport.upsert({
      where: { projectId },
      create: { projectId, homepageUrl, status: 'queued', errorMessage: null },
      update: { homepageUrl, status: 'queued', errorMessage: null },
    });
    await this.importQueue.add(
      ONBOARDING_IMPORT_JOB_NAME,
      { projectId, homepageUrl, founderId },
      { attempts: 1 },
    );
    this.logger.log({ projectId, homepageUrl }, 'onboarding import enqueued');
    return { status: 'queued' };
  }

  /** Status for the reveal's poll. 'none' = never imported (skip path). */
  async getImportStatus(
    projectId: string,
  ): Promise<{ status: string; errorMessage?: string }> {
    const row = await this.prisma.onboardingImport.findUnique({ where: { projectId } });
    if (!row) return { status: 'none' };
    return row.errorMessage
      ? { status: row.status, errorMessage: row.errorMessage }
      : { status: row.status };
  }
```

`autoImport()` itself stays byte-for-byte unchanged.

- [ ] **Step 6: Controller + module.** In the controller, replace the `autoImport` handler body and add the status route:

```ts
  /**
   * POST /api/projects/:projectId/onboarding/auto-import
   * Enqueues the async import job and returns immediately. Idempotent while
   * a run is queued/running. Progress is polled via GET /import-status.
   */
  @Post('auto-import')
  @HttpCode(202)
  async autoImport(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AutoImportDto,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    const result = await this.service.startImport(projectId, dto.homepageUrl, founder.id);
    return { data: result };
  }

  /**
   * GET /api/projects/:projectId/onboarding/import-status
   * 'none' | 'queued' | 'running' | 'ready' | 'failed' (+ errorMessage on failed).
   */
  @Get('import-status')
  async importStatus(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    return { data: await this.service.getImportStatus(projectId) };
  }
```

In `onboarding-import.module.ts` add `OnboardingImportProcessor` to `providers` (import it).

- [ ] **Step 7: Run all onboarding-import api specs → green; then commit:**

```bash
git add services/api/src/modules/knowledge-base/onboarding-import
git commit -m "feat(api): async onboarding import — queue job, 202 enqueue, import-status endpoint"
```

---

### Task 3: Parallel inner-page crawl

**Files:**
- Modify: `services/api/src/modules/knowledge-base/extractors/site-crawler.ts`
- Modify: its spec (same directory, `site-crawler.spec.ts` — confirm filename by listing the dir)

- [ ] **Step 1: Extend the spec first.** Add cases: (a) with 8 ranked candidates and `maxPages: 12`, all fetches still happen and results respect ranking-independent assembly (order of `pages` may follow ranked order of successful fetches — assert set equality, not order); (b) one candidate's `extractFromUrl` rejecting does not lose the others in its batch; (c) `maxPages: 2` returns exactly 2 pages even though a batch of 4 was fetched; (d) byte budget: pages stop accumulating once `maxTotalBytes` is crossed (assembly may include the page that crossed the line — match current semantics: it's added, THEN the loop stops). Mirror the existing spec's mocking style for `extractFromUrl`/markitdown.

- [ ] **Step 2: Verify new cases fail** against the serial implementation where behavior differs (at minimum case (c)/(d) semantics and (b) under batching).

- [ ] **Step 3: Implement batching.** Replace the serial `for (const url of ranked)` loop with batches of 4:

```ts
  // 3. Fetch up to maxPages, honoring the combined byte budget.
  //    Batched 4-wide: inner pages are independent, and serial fetching made
  //    the founder-facing import crawl take 10-20s on real sites.
  const CRAWL_CONCURRENCY = 4;
  const pages: CrawledPage[] = [];
  let bytesUsed = Buffer.byteLength(rootMarkdown, 'utf-8');
  for (let i = 0; i < ranked.length; i += CRAWL_CONCURRENCY) {
    if (pages.length >= opts.maxPages) break;
    if (bytesUsed >= opts.maxTotalBytes) {
      logger.log(
        { rootUrl, fetched: pages.length, bytesUsed },
        'crawl: hit maxTotalBytes; stopping',
      );
      break;
    }
    const batch = ranked.slice(i, i + CRAWL_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (url) => {
        try {
          const md = await extractFromUrl(
            url,
            { timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes },
            client,
          );
          return { url, md };
        } catch (err) {
          logger.warn({ url, err: String(err) }, 'crawl: inner page fetch failed; skipping');
          return null;
        }
      }),
    );
    for (const r of results) {
      if (!r) continue;
      if (pages.length >= opts.maxPages) break;
      if (bytesUsed >= opts.maxTotalBytes) break;
      const size = Buffer.byteLength(r.md, 'utf-8');
      // Skip pages whose extracted body is too thin to be useful —
      // mostly empty layouts or boilerplate-only routes.
      if (size < 200) {
        logger.log({ url: r.url, size }, 'crawl: page too thin; skipping');
        continue;
      }
      pages.push({ url: r.url, markdown: r.md });
      bytesUsed += size;
    }
  }
```

SSRF guard, timeouts, thin-page filter, root fetch, candidate ranking: untouched.

- [ ] **Step 4: Full crawler spec green; commit** `feat(api): parallel inner-page crawl (4-wide batches)`.

---

### Task 4: Frontend client, status hook, step-1 fire-and-navigate

**Files:**
- Modify: `apps/web/src/lib/onboarding-client.ts` (+ its test file if one exists — check)
- Create: `apps/web/src/lib/hooks/import-status.ts`
- Create: `apps/web/src/lib/hooks/import-status.test.ts` (or `.tsx` matching neighbors)
- Modify: `apps/web/src/routes/onboarding/step-1-project.tsx` and its test file
- Modify: `apps/web/src/lib/query-keys.ts` (add `importStatus` key — read the file and follow its pattern)

- [ ] **Step 1: Client functions (TDD if a client test file exists; otherwise typecheck-driven).** In `onboarding-client.ts`, replace `autoImportProductFacts` with:

```ts
export type ImportStatus = {
  status: 'none' | 'queued' | 'running' | 'ready' | 'failed';
  errorMessage?: string;
};

/** Kick off the async site import. Returns immediately (202). */
export async function startAutoImport(
  projectId: string,
  homepageUrl: string,
): Promise<{ status: string }> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/auto-import`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ homepageUrl }),
  });
  return handleResponse<{ status: string }>(res);
}

/** Poll the import job's status for the reveal progress surface. */
export async function fetchImportStatus(projectId: string): Promise<ImportStatus> {
  const res = await fetch(`${API_URL}/projects/${projectId}/onboarding/import-status`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handleResponse<ImportStatus>(res);
}
```

First `grep -rn "autoImportProductFacts" apps/web/src` — the wizard step 1 should be the only caller; update all hits. Keep `fetchProductFacts` untouched.

- [ ] **Step 2: Hook (TDD)** — `import-status.ts`, modeled on `useStarterEmails`:

```ts
// Import-status poll for the onboarding reveal. Polls every 2s while the
// async import is queued/running; stops on ready/failed/none.
import { useQuery } from '@tanstack/react-query';
import { fetchImportStatus, type ImportStatus } from '@/lib/onboarding-client';
import { qk } from '@/lib/query-keys';

export function useImportStatus(projectId: string | null) {
  return useQuery({
    queryKey: qk.importStatus(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useImportStatus called without projectId');
      return fetchImportStatus(projectId);
    },
    enabled: projectId !== null,
    refetchInterval: (query) => {
      const data = query.state.data as ImportStatus | undefined;
      if (!data) return 2000;
      return data.status === 'queued' || data.status === 'running' ? 2000 : false;
    },
  });
}
```

Test the stop conditions (polling continues for queued/running, stops for ready/failed/none) the same way the starter-emails hook is tested — check for an existing hook test to mirror; if none exists, test via a tiny harness component or skip interval assertions and test enabled/queryFn wiring.

- [ ] **Step 3: Step-1 rewiring (tests first).** Update step-1's test file: the submit path now (a) calls `startAutoImport`, (b) does NOT write `productFacts` to scratch, (c) navigates to `/onboarding/reveal` without any "Reading your site" screen; (d) a rejected `startAutoImport` shows the inline error and stays. Then in `step-1-project.tsx`:
  - `handleSubmit`: replace the `autoImportProductFacts` call + scratch write with:

```ts
      try {
        await startAutoImport(projectId, normalized);
        patchScratch({ homepageUrl: normalized });
        patchScratchForProject(projectId, { homepageUrl: normalized });
      } catch (err) {
        // POST itself failed (network / validation) — keep the founder here.
        patchScratch({ homepageUrl: normalized });
        patchScratchForProject(projectId, { homepageUrl: normalized });
        setImportFailed(true);
        setError(
          err instanceof Error
            ? `We couldn't start reading ${normalized.replace(/^https?:\/\//, '')} — try again, or continue anyway and add knowledge base docs later. (${err.message})`
            : 'Import failed to start. Try again, or continue anyway.',
        );
        return;
      }
```

  - Delete the `phase === 'crawling'` full-screen return block, the rotating caption strings/interval and `setPhase('crawling')`; remove the `phase` state entirely if nothing else uses it. Keep `submitting` to disable the button. Keep the `importFailed` "Continue anyway" second-submit branch.

- [ ] **Step 4: Web tests for the three touched areas green; commit** `feat(web): fire-and-navigate site import + status poll hook`.

---

### Task 5: Reveal progress gating + facts-hydration check + full verification

**Files:**
- Modify: `apps/web/src/components/onboarding/reveal-step.tsx` + `reveal-step.test.tsx`
- Modify: `apps/web/src/components/onboarding/starter-email-pane.tsx` + its test (add optional pending label)
- Verify (read-only unless broken): the facts-editing step's `fetchProductFacts` fallback

- [ ] **Step 1: Pane pending label (TDD).** `StarterEmailPane` gains an optional prop `pendingLabel?: string` (default `'Writing your email…'`) rendered in the pending branch instead of the hardcoded string. Test: passing `pendingLabel="Reading your site…"` renders it; omitting keeps the default.

- [ ] **Step 2: Reveal tests for the five gating states.** Mock `useImportStatus` (new) alongside the existing mocks. With NO starter-email rows:
  1. status `running` → tabs render + pane shows "Reading your site…";
  2. status `ready` (warm-up) → pane shows "Writing your email…";
  3. status `failed` with errorMessage → "couldn't read your site" empty state showing the message; Continue still present;
  4. status `none` → existing "add knowledge docs" empty state;
  5. rows exist (status anything) → normal spotlight (existing tests already cover; keep them).
  Stall: after 120 s in any no-rows state the "taking longer than usual" copy appears — keep/adapt the existing stall test; the timer now arms on `noRows` regardless of status (it already does — verify, don't duplicate).

- [ ] **Step 3: Reveal implementation.** In `reveal-step.tsx`:
  - Add `const importStatus = useImportStatus(projectId);` and derive `const status = importStatus.data?.status ?? 'queued';` (undefined while loading → treat as in-flight, NOT failed).
  - Replace `importSucceeded = Boolean(state.scratch.productFacts)` with status-based gating:

```ts
  const importInFlight = status === 'queued' || status === 'running';
  const importFailed = status === 'failed';
  const importSkipped = status === 'none';
  // Empty state when there will never be rows (failed/skipped), or when the
  // stall timer fires with nothing to show.
  const showEmptyState = noRows && (importFailed || importSkipped || stalled);
```

  - Empty-state copy: `failed` → the existing "We couldn't read your site…" branch, appending `importStatus.data?.errorMessage` when present (small muted line); `none` → existing knowledge-docs branch; `stalled` → existing "taking longer than usual" branch. Adjust the current ternary into the three-way selection.
  - Pane: `pendingLabel={importInFlight ? 'Reading your site…' : 'Writing your email…'}` (only matters while rows are pending/missing).
  - Drop `useWizardState` from this component if `scratch.productFacts` was its only use (check other reads first).

- [ ] **Step 4: Facts hydration check.** `grep -rn "fetchProductFacts\|productFacts" apps/web/src/routes/onboarding/ apps/web/src/components/onboarding/` — confirm the facts-editing surface falls back to `GET /product-facts` when scratch lacks `productFacts` (this is now the NORMAL path, not recovery). If any step renders an empty form without calling the fallback, wire `fetchProductFacts` in following the documented recovery pattern and add/adjust its test. Report what you found either way.

- [ ] **Step 5: Full verification + commit.**

```bash
pnpm --filter @ai-revenue-manager/web exec vitest run
pnpm --filter @ai-revenue-manager/api exec jest src/modules/knowledge-base
pnpm turbo check-types
pnpm turbo build --filter=@ai-revenue-manager/web --filter=@ai-revenue-manager/api
git add -A apps/web/src
git commit -m "feat(web): reveal is the import progress surface — status-gated states"
```

---

## Self-Review Notes

- Spec coverage: model/migration/queue (T1), processor + idempotent enqueue + 202 + import-status (T2), parallel crawl (T3), client/hook/step-1 (T4), reveal gating incl. stall-any-state + errorMessage display + facts hydration verification (T5). Failure paths: POST-fails (T4 step 3d), job-fails (T2 + T5 state 3), stuck-running (T5 stall note).
- Type consistency: `ImportStatus.status` union matches the backend's five strings; job payload `{ projectId, homepageUrl, founderId }` consistent across processor spec/impl/service; `pendingLabel` prop name used in both T5 steps.
- The e2e update (T2 step 2) intentionally instructs reading the file first — it is 852 lines and pre-dates this change; the implementer adapts rather than blind-replaces.
