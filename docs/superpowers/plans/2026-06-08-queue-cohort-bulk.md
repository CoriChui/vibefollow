# Queue Cohort-Wide Bulk Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a queue cluster's bulk actions ("Approve all N") act on the *entire* cohort of pending drafts for a `(trigger, status)` server-side — not just the paginated page currently loaded — and make the cluster/list labels tell the truth about how many drafts exist vs. are loaded.

**Architecture:** Two halves. (1) A new server-side selector-based bulk service (`ClusterActionsService`) + controller that approve/skip/postpone *every* draft matching `(projectId, triggerRule, status)` owned by the founder — modeled directly on the existing explicit-cohort `CohortActionsService`. Bulk approve/skip is a pure status transition; all send-time protections (DKIM gate, 20/h throttle, quiet hours) remain enforced downstream by the deadline cron, so cohort-wide approve introduces **no** new send bypass. (2) A `cluster-counts` read endpoint (`groupBy(triggerRule, status)`) so the frontend knows each cluster's true total, lets the `ClusterCard` label and act on the whole cohort, and un-hides "Load more" under a trigger filter.

**Tech Stack:** NestJS 11 + Prisma 6 (backend), Vite + React 19 + TanStack Query (frontend), Jest + ts-jest (api tests), Vitest + Testing Library (web tests). All api tests run `TZ=UTC`.

**Branch:** `feat/queue-cohort-bulk` (already created off `main`).

---

## Context the implementer needs (read before starting)

**Existing template files — read these first:**
- `services/api/src/modules/drafts/cohort-actions.service.ts` — the explicit-cohort bulk service. Mirror its structure: ownership assertion, `updateMany` for approve/skip, per-row loop for postpone, `{ affected, skipped }` result, pino logging.
- `services/api/src/modules/drafts/cohort-actions.controller.ts` — `@Controller('projects/:projectId/cohort-drafts')`, `@CurrentFounder()`, `@HttpCode(200)`, `{ data: ... }` envelope.
- `services/api/src/modules/drafts/drafts.service.ts` — `DraftActionsService`. Note the per-draft allowed-status lists (the bulk guards must match these exactly):
  - approve source: `pending | edited | escalated` (cohort variant also allows `postponed`)
  - skip source: `pending | approved | edited | escalated | postponed`
  - postpone source: `pending | escalated`
  Also note `countsByStatusForProject` (the `groupBy(['status'])` pattern the new cluster-counts method copies) and the `project.findFirst({ where: { id, founderId } })` ownership check.
- `services/api/src/modules/drafts/cohort-actions.service.spec.ts` — the test style to mirror for the new service spec (Prisma mocked via `jest.fn()`s).
- `apps/web/src/lib/cohort-actions-client.ts` — the fetch-client template (headers, `handle<T>`, envelope unwrap).
- `apps/web/src/lib/hooks/drafts.ts` — `useDrafts` / `useDraftsInfinite` / `useDraftCounts`; query keys via `qk.drafts(projectId)` / `qk.draftCounts(projectId)`.
- `apps/web/src/components/cluster-card.tsx` — the component to extend.
- `apps/web/src/routes/projects/queue.tsx` — clustering (`clusterKeyFor`, `groupByCohort`), render (~line 1378), `activeTotal` (~line 1133), "Showing X of Y" + Load more (~line 1417).

**Conventions (project CLAUDE.md):** Conventional Commits; NO Co-Authored-By / AI attribution lines. No `any`. No floating promises. Response envelope `{ data, meta? }`; errors `{ errors: [{ code, message, field? }] }`. Luxon for dates. snake_case DB via Prisma `@map`/`@@map` (`triggerRule` ↔ `trigger_rule`).

**Key facts:**
- `QueueTab` / `ClusterTab` values are identical to the `DraftStatus` names for the tabbed statuses: `pending`, `escalated`, `auto_sent`, `approved`, `postponed`, `skipped`. So a cluster's status **equals** the active tab name, and `clusterKeyFor` returns `` `${triggerRule}|${status}` `` on non-escalated tabs (escalated appends a normalized reason).
- `DraftStatus` enum members: `pending, escalated, approved, edited, postponed, auto_sent, skipped, expired, pending_reply`.
- Postpone hours allowed set: `1 | 2 | 3 | 4 | 8 | 24`.

**Scope cut (YAGNI, documented):** The cohort-wide bulk button is wired for **non-escalated tabs only**. The escalated tab's cluster key includes a *normalized* escalation reason (freeform LLM strings collapse into `model_self_escalated`), which can't be reproduced as a clean DB selector. On the escalated tab the `ClusterCard` keeps its existing loaded-rows loop. Needs-review volume is low, so this is acceptable. No `send-now` bulk variant (the explicit-cohort one exists for voice campaigns; implicit clusters don't need it).

---

## File Structure

**Backend (create):**
- `services/api/src/modules/drafts/cluster-actions.service.ts` — selector-based bulk approve/skip/postpone over `(projectId, triggerRule, status)`. One responsibility: bulk status transitions for implicit clusters.
- `services/api/src/modules/drafts/cluster-actions.controller.ts` — `@Controller('projects/:projectId/drafts/bulk')`, three POST routes.
- `services/api/src/modules/drafts/dto/bulk-cluster-action.dto.ts` — `BulkClusterActionDto` (`triggerRule`, `status`) + `BulkClusterPostponeDto` (adds `hours`).
- `services/api/src/modules/drafts/cluster-actions.service.spec.ts` — unit tests.

**Backend (modify):**
- `services/api/src/modules/drafts/drafts.service.ts` — add `clusterCountsForProject`.
- `services/api/src/modules/drafts/drafts.controller.ts` — add `GET cluster-counts` to `DraftsListController`.
- `services/api/src/modules/drafts/drafts.module.ts` — register `ClusterActionsService` + `ClusterActionsController`.

**Frontend (create):**
- `apps/web/src/lib/cluster-actions-client.ts` — `approveDraftCluster` / `skipDraftCluster` / `postponeDraftCluster`.
- `apps/web/src/lib/cluster-actions-client.test.ts` — client unit tests.

**Frontend (modify):**
- `apps/web/src/lib/drafts-client.ts` — add `listClusterCounts` + `ClusterCount` type.
- `apps/web/src/lib/hooks/drafts.ts` — add `useClusterCounts`.
- `apps/web/src/lib/query-keys.ts` — add `qk.clusterCounts(projectId)`.
- `apps/web/src/components/cluster-card.tsx` — `cohortTotal` + `bulkSelector` props; server-call path.
- `apps/web/src/components/cluster-card.test.tsx` — cover both paths.
- `apps/web/src/routes/projects/queue.tsx` — cluster-counts map, pass props, honest `activeTotal` under filter, un-hide Load more.

---

## Task 1: Backend — cluster-counts read endpoint

**Files:**
- Modify: `services/api/src/modules/drafts/drafts.service.ts`
- Modify: `services/api/src/modules/drafts/drafts.controller.ts`
- Test: `services/api/src/modules/drafts/drafts.service.spec.ts`

- [ ] **Step 1: Write the failing test.** Append to `drafts.service.spec.ts` (mirror the existing `countsByStatusForProject` test's mock setup — `prisma.project.findFirst` and `prisma.draft.groupBy` are jest mocks on the mocked PrismaService):

```ts
describe('clusterCountsForProject', () => {
  it('returns per (triggerRule, status) counts for an owned project', async () => {
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'proj-1' });
    (prisma.draft.groupBy as jest.Mock).mockResolvedValue([
      { triggerRule: 'onboarding_stall', status: 'pending', _count: { _all: 174 } },
      { triggerRule: 'renewal_reminder', status: 'escalated', _count: { _all: 1 } },
    ]);

    const result = await service.clusterCountsForProject('founder-1', 'proj-1');

    expect(prisma.draft.groupBy).toHaveBeenCalledWith({
      by: ['triggerRule', 'status'],
      where: { projectId: 'proj-1' },
      _count: { _all: true },
    });
    expect(result).toEqual([
      { triggerRule: 'onboarding_stall', status: 'pending', count: 174 },
      { triggerRule: 'renewal_reminder', status: 'escalated', count: 1 },
    ]);
  });

  it('throws project_not_found when the founder does not own the project', async () => {
    (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);
    await expect(service.clusterCountsForProject('founder-1', 'proj-x')).rejects.toMatchObject({
      response: { code: 'project_not_found' },
    });
  });
});
```

- [ ] **Step 2: Run it to confirm it fails.**

Run: `cd services/api && pnpm exec jest src/modules/drafts/drafts.service.spec.ts -t clusterCountsForProject`
Expected: FAIL — `service.clusterCountsForProject is not a function`.

- [ ] **Step 3: Implement `clusterCountsForProject`.** Add to `DraftActionsService` in `drafts.service.ts`, directly after `countsByStatusForProject`:

```ts
  /**
   * Per (triggerRule, status) row counts for a project. Drives the queue's
   * implicit-cluster labels: each ClusterCard groups one (triggerRule, status)
   * pair, so this is the exact total it should display — independent of how
   * many drafts the paginated list has loaded into the browser.
   */
  async clusterCountsForProject(
    founderId: string,
    projectId: string,
  ): Promise<Array<{ triggerRule: string; status: DraftStatus; count: number }>> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    const grouped = await this.prisma.draft.groupBy({
      by: ['triggerRule', 'status'],
      where: { projectId },
      _count: { _all: true },
    });

    return grouped.map((g) => ({
      triggerRule: g.triggerRule,
      status: g.status,
      count: g._count._all,
    }));
  }
```

- [ ] **Step 4: Run the test to confirm it passes.**

Run: `cd services/api && pnpm exec jest src/modules/drafts/drafts.service.spec.ts -t clusterCountsForProject`
Expected: PASS (2 tests).

- [ ] **Step 5: Add the controller route.** In `drafts.controller.ts`, add to `DraftsListController` (after the `counts` method, before the class closes):

```ts
  /**
   * GET /api/projects/:projectId/drafts/cluster-counts
   *
   * One row per (triggerRule, status) with its count. The queue uses this to
   * label each implicit-cluster card with its true cohort total and to decide
   * when to offer a cohort-wide bulk action (loaded rows < true total).
   */
  @Get('cluster-counts')
  async clusterCounts(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return { data: await this.draftsService.clusterCountsForProject(founder.id, projectId) };
  }
```

- [ ] **Step 6: Typecheck + commit.**

Run: `pnpm turbo check-types --filter=@ai-revenue-manager/api`
Expected: clean.

```bash
git add services/api/src/modules/drafts/drafts.service.ts services/api/src/modules/drafts/drafts.controller.ts services/api/src/modules/drafts/drafts.service.spec.ts
git commit -m "feat(api): cluster-counts endpoint — per (trigger, status) draft totals"
```

---

## Task 2: Backend — ClusterActionsService + controller (cohort-wide bulk)

**Files:**
- Create: `services/api/src/modules/drafts/dto/bulk-cluster-action.dto.ts`
- Create: `services/api/src/modules/drafts/cluster-actions.service.ts`
- Create: `services/api/src/modules/drafts/cluster-actions.controller.ts`
- Create: `services/api/src/modules/drafts/cluster-actions.service.spec.ts`
- Modify: `services/api/src/modules/drafts/drafts.module.ts`

- [ ] **Step 1: Create the DTOs.** `dto/bulk-cluster-action.dto.ts`:

```ts
import { IsEnum, IsIn, IsInt, IsNotEmpty, IsString } from 'class-validator';
import { DraftStatus } from '@prisma/client';

const ALLOWED_HOURS = [1, 2, 3, 4, 8, 24] as const;

/** Selector for a cohort-wide bulk action over an implicit cluster. */
export class BulkClusterActionDto {
  /** The triggerRule the cluster groups (e.g. "onboarding_stall"). */
  @IsString()
  @IsNotEmpty()
  triggerRule!: string;

  /** The exact draft status the cluster represents (= the active queue tab). */
  @IsEnum(DraftStatus)
  status!: DraftStatus;
}

export class BulkClusterPostponeDto extends BulkClusterActionDto {
  @IsInt()
  @IsIn(ALLOWED_HOURS)
  hours!: number;
}
```

- [ ] **Step 2: Write the failing service spec.** `cluster-actions.service.spec.ts` (mirror `cohort-actions.service.spec.ts` mock style):

```ts
import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ClusterActionsService } from './cluster-actions.service.js';
import { PrismaService } from '../../database/prisma.service.js';

const FOUNDER = 'founder-1';
const PROJECT = '00000000-0000-4000-a000-000000000001';

describe('ClusterActionsService', () => {
  let service: ClusterActionsService;
  let prisma: {
    project: { findFirst: jest.Mock };
    draft: { updateMany: jest.Mock; findMany: jest.Mock; update: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      project: { findFirst: jest.fn().mockResolvedValue({ id: PROJECT }) },
      draft: {
        updateMany: jest.fn().mockResolvedValue({ count: 174 }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [ClusterActionsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(ClusterActionsService);
  });

  describe('approveCluster', () => {
    it('updateMany scoped to (projectId, triggerRule, status) → approved; returns affected', async () => {
      const res = await service.approveCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending' as never,
      });
      expect(prisma.draft.updateMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT, triggerRule: 'onboarding_stall', status: 'pending' },
        data: { status: 'approved' },
      });
      expect(res).toEqual({ triggerRule: 'onboarding_stall', status: 'pending', affected: 174 });
    });

    it('rejects a terminal source status with 422 invalid_transition', async () => {
      await expect(
        service.approveCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'auto_sent' as never,
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.draft.updateMany).not.toHaveBeenCalled();
    });

    it('throws project_not_found when the founder does not own the project', async () => {
      prisma.project.findFirst.mockResolvedValue(null);
      await expect(
        service.approveCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'pending' as never,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.draft.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('skipCluster', () => {
    it('updateMany → skipped with skippedAt set', async () => {
      prisma.draft.updateMany.mockResolvedValue({ count: 3 });
      const res = await service.skipCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending' as never,
      });
      const call = prisma.draft.updateMany.mock.calls[0][0];
      expect(call.where).toEqual({
        projectId: PROJECT,
        triggerRule: 'onboarding_stall',
        status: 'pending',
      });
      expect(call.data.status).toBe('skipped');
      expect(call.data.skippedAt).toBeInstanceOf(Date);
      expect(res.affected).toBe(3);
    });
  });

  describe('postponeCluster', () => {
    it('bumps deadline_at by hours and flips status → postponed per matching row', async () => {
      const future = new Date(Date.now() + 60 * 60 * 1000);
      prisma.draft.findMany.mockResolvedValue([
        { id: 'd1', deadlineAt: future },
        { id: 'd2', deadlineAt: null },
      ]);
      const res = await service.postponeCluster(FOUNDER, PROJECT, {
        triggerRule: 'onboarding_stall',
        status: 'pending' as never,
        hours: 2,
      });
      expect(prisma.draft.findMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT, triggerRule: 'onboarding_stall', status: 'pending' },
        select: { id: true, deadlineAt: true },
      });
      expect(prisma.draft.update).toHaveBeenCalledTimes(2);
      const d1 = prisma.draft.update.mock.calls[0][0];
      expect(d1.where).toEqual({ id: 'd1' });
      expect(d1.data.status).toBe('postponed');
      expect(d1.data.deadlineAt).toBeInstanceOf(Date);
      expect(res.affected).toBe(2);
    });

    it('rejects postpone from a non-postponable status with 422', async () => {
      await expect(
        service.postponeCluster(FOUNDER, PROJECT, {
          triggerRule: 'onboarding_stall',
          status: 'approved' as never,
          hours: 2,
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.draft.findMany).not.toHaveBeenCalled();
    });
  });
});
```

- [ ] **Step 3: Run it to confirm it fails.**

Run: `cd services/api && pnpm exec jest src/modules/drafts/cluster-actions.service.spec.ts`
Expected: FAIL — cannot find module `./cluster-actions.service.js`.

- [ ] **Step 4: Implement the service.** `cluster-actions.service.ts`:

```ts
/**
 * ClusterActionsService — bulk operations over an IMPLICIT cluster of drafts,
 * selected by (projectId, triggerRule, status) rather than by an explicit
 * CohortDraft id (that's CohortActionsService's job).
 *
 * Why this exists:
 *   The queue groups trigger-engine drafts that share a (triggerRule, status)
 *   into one ClusterCard. The list view is paginated (50/page), so the
 *   founder may see "50 loaded" while 174 actually match. Looping the
 *   per-draft endpoints over the loaded page would silently leave the
 *   unloaded remainder behind. This service acts on EVERY matching row in
 *   one statement, regardless of what the browser has loaded.
 *
 * Safety:
 *   approve / skip only flip Draft.status — they never send mail. Every
 *   send-time protection (DKIM verification gate, 20/h throttle, quiet
 *   hours) lives in the deadline-cron processor, which runs AFTER a draft
 *   reaches `approved`/`pending`. So a cohort-wide approve introduces NO
 *   new send bypass; the cron still gates each row at fire time.
 *
 * Ownership: every method asserts the founder owns the project before
 * touching any draft.
 */

import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DraftStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { BulkClusterActionDto, BulkClusterPostponeDto } from './dto/bulk-cluster-action.dto.js';

/**
 * Allowed SOURCE statuses per action — kept identical to the per-draft lists
 * in DraftActionsService so single-row and cohort-wide bulk agree on what's
 * legal. A cluster represents exactly one status, so we validate that single
 * status up front rather than filtering a mixed set.
 */
const APPROVE_SOURCE: DraftStatus[] = ['pending', 'edited', 'escalated', 'postponed'];
const SKIP_SOURCE: DraftStatus[] = ['pending', 'approved', 'edited', 'escalated', 'postponed'];
const POSTPONE_SOURCE: DraftStatus[] = ['pending', 'escalated'];

export interface ClusterActionResult {
  triggerRule: string;
  status: DraftStatus;
  /** Number of drafts actually transitioned by this call. */
  affected: number;
}

@Injectable()
export class ClusterActionsService {
  private readonly logger = new Logger(ClusterActionsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Approve every draft matching (projectId, triggerRule, status). */
  async approveCluster(
    founderId: string,
    projectId: string,
    dto: BulkClusterActionDto,
  ): Promise<ClusterActionResult> {
    await this.assertOwnedProject(founderId, projectId);
    this.assertSource(dto.status, APPROVE_SOURCE, 'approve');

    const res = await this.prisma.draft.updateMany({
      where: { projectId, triggerRule: dto.triggerRule, status: dto.status },
      data: { status: DraftStatus.approved },
    });

    this.logger.log(
      { projectId, triggerRule: dto.triggerRule, fromStatus: dto.status, affected: res.count },
      'cluster approved',
    );
    return { triggerRule: dto.triggerRule, status: dto.status, affected: res.count };
  }

  /** Skip every draft matching (projectId, triggerRule, status). */
  async skipCluster(
    founderId: string,
    projectId: string,
    dto: BulkClusterActionDto,
  ): Promise<ClusterActionResult> {
    await this.assertOwnedProject(founderId, projectId);
    this.assertSource(dto.status, SKIP_SOURCE, 'skip');

    const res = await this.prisma.draft.updateMany({
      where: { projectId, triggerRule: dto.triggerRule, status: dto.status },
      data: { status: DraftStatus.skipped, skippedAt: DateTime.utc().toJSDate() },
    });

    this.logger.log(
      { projectId, triggerRule: dto.triggerRule, fromStatus: dto.status, affected: res.count },
      'cluster skipped',
    );
    return { triggerRule: dto.triggerRule, status: dto.status, affected: res.count };
  }

  /**
   * Bump deadline_at by `hours` on every matching draft and flip → postponed.
   * Mirrors CohortActionsService.postponeCohort: no quiet-hours combiner here
   * — the deadline-check cron re-applies the quiet-hours filter on its next
   * tick.
   */
  async postponeCluster(
    founderId: string,
    projectId: string,
    dto: BulkClusterPostponeDto,
  ): Promise<ClusterActionResult> {
    await this.assertOwnedProject(founderId, projectId);
    this.assertSource(dto.status, POSTPONE_SOURCE, 'postpone');

    const now = DateTime.utc();
    const drafts = await this.prisma.draft.findMany({
      where: { projectId, triggerRule: dto.triggerRule, status: dto.status },
      select: { id: true, deadlineAt: true },
    });

    let affected = 0;
    for (const d of drafts) {
      const base =
        d.deadlineAt && d.deadlineAt > now.toJSDate() ? DateTime.fromJSDate(d.deadlineAt) : now;
      const newDeadline = base.plus({ hours: dto.hours }).toJSDate();
      await this.prisma.draft.update({
        where: { id: d.id },
        data: { status: DraftStatus.postponed, deadlineAt: newDeadline, postponedAt: now.toJSDate() },
      });
      affected++;
    }

    this.logger.log(
      { projectId, triggerRule: dto.triggerRule, hours: dto.hours, affected },
      'cluster postponed',
    );
    return { triggerRule: dto.triggerRule, status: dto.status, affected };
  }

  // ── helpers ────────────────────────────────────────────────────────────

  /** Assert the founder owns the project; 404 (project_not_found) otherwise. */
  private async assertOwnedProject(founderId: string, projectId: string): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException({
        errors: [{ code: 'project_not_found', message: 'Project not found.' }],
      });
    }
  }

  /** 422 invalid_transition when the cluster's status can't take this action. */
  private assertSource(status: DraftStatus, allowed: DraftStatus[], action: string): void {
    if (!allowed.includes(status)) {
      throw new UnprocessableEntityException({
        errors: [
          {
            code: 'invalid_transition',
            message: `Cannot bulk ${action} drafts with status '${status}'. Allowed: ${allowed.join(', ')}`,
          },
        ],
      });
    }
  }
}
```

- [ ] **Step 5: Run the spec to confirm it passes.**

Run: `cd services/api && pnpm exec jest src/modules/drafts/cluster-actions.service.spec.ts`
Expected: PASS (6 tests).

- [ ] **Step 6: Create the controller.** `cluster-actions.controller.ts`:

```ts
/**
 * ClusterActionsController — REST surface for cohort-wide bulk actions on an
 * implicit cluster, selected by (triggerRule, status) in the request body.
 *
 * Routes:
 *   POST /api/projects/:projectId/drafts/bulk/approve   { triggerRule, status }
 *   POST /api/projects/:projectId/drafts/bulk/skip      { triggerRule, status }
 *   POST /api/projects/:projectId/drafts/bulk/postpone  { triggerRule, status, hours }
 *
 * Ownership is asserted inside ClusterActionsService.
 */

import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ClusterActionsService } from './cluster-actions.service.js';
import { BulkClusterActionDto, BulkClusterPostponeDto } from './dto/bulk-cluster-action.dto.js';

@Controller('projects/:projectId/drafts/bulk')
export class ClusterActionsController {
  constructor(private readonly clusterActions: ClusterActionsService) {}

  @Post('approve')
  @HttpCode(200)
  async approve(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BulkClusterActionDto,
  ) {
    return { data: await this.clusterActions.approveCluster(founder.id, projectId, dto) };
  }

  @Post('skip')
  @HttpCode(200)
  async skip(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BulkClusterActionDto,
  ) {
    return { data: await this.clusterActions.skipCluster(founder.id, projectId, dto) };
  }

  @Post('postpone')
  @HttpCode(200)
  async postpone(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BulkClusterPostponeDto,
  ) {
    return { data: await this.clusterActions.postponeCluster(founder.id, projectId, dto) };
  }
}
```

- [ ] **Step 7: Register in the module.** In `drafts.module.ts`: add imports, add `ClusterActionsService` to `providers`, add `ClusterActionsController` to `controllers`. Resulting changed lines:

```ts
import { ClusterActionsService } from './cluster-actions.service.js';
import { ClusterActionsController } from './cluster-actions.controller.js';
```
```ts
  providers: [
    ClockService,
    DraftsDeadlineScheduler,
    DraftsDeadlineProcessor,
    DraftActionsService,
    CohortActionsService,
    ClusterActionsService,
  ],
  controllers: [
    DraftsListController,
    DraftsController,
    CohortActionsController,
    ClusterActionsController,
  ],
```

- [ ] **Step 8: Typecheck + run drafts suite + commit.**

Run: `pnpm turbo check-types --filter=@ai-revenue-manager/api` → clean.
Run: `cd services/api && pnpm exec jest src/modules/drafts/cluster-actions.service.spec.ts` → PASS.

```bash
git add services/api/src/modules/drafts/cluster-actions.service.ts services/api/src/modules/drafts/cluster-actions.controller.ts services/api/src/modules/drafts/dto/bulk-cluster-action.dto.ts services/api/src/modules/drafts/cluster-actions.service.spec.ts services/api/src/modules/drafts/drafts.module.ts
git commit -m "feat(api): cohort-wide bulk approve/skip/postpone for implicit clusters"
```

---

## Task 3: Frontend — cluster client + counts client + hook

**Files:**
- Create: `apps/web/src/lib/cluster-actions-client.ts`
- Create: `apps/web/src/lib/cluster-actions-client.test.ts`
- Modify: `apps/web/src/lib/drafts-client.ts`
- Modify: `apps/web/src/lib/query-keys.ts`
- Modify: `apps/web/src/lib/hooks/drafts.ts`

- [ ] **Step 1: Add `listClusterCounts` to `drafts-client.ts`.** Read the existing `listDraftCounts` in that file and mirror it (same `API_URL`, `makeHeaders`, envelope unwrap). Add near `listDraftCounts`:

```ts
export interface ClusterCount {
  triggerRule: string;
  status: string;
  count: number;
}

/**
 * Per (triggerRule, status) counts — the true cohort total behind each queue
 * cluster card, independent of pagination. Backed by
 * GET /projects/:projectId/drafts/cluster-counts.
 */
export async function listClusterCounts(projectId: string): Promise<ClusterCount[]> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/cluster-counts`, {
    method: 'GET',
    credentials: 'include',
    headers: makeHeaders(),
  });
  return handle<ClusterCount[]>(res);
}
```
(If `drafts-client.ts`'s response helper is named differently than `handle`, match the file's actual helper — read it first.)

- [ ] **Step 2: Create `cluster-actions-client.ts`.** Mirror `cohort-actions-client.ts` exactly for headers/handle:

```ts
// Client for cohort-wide bulk actions on an implicit queue cluster — wraps
// ClusterActionsController. Selector-based: acts on EVERY draft matching
// (triggerRule, status), not just the loaded page. Mirrors
// cohort-actions-client.ts for grep-discoverability.

import { parseWebEnv } from './env';

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

const API_URL = getApiUrl();
const TOKEN_KEY = 'arm.token';

function makeHeaders(): HeadersInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as { errors?: Array<{ code: string; message: string }> };
    if (errBody?.errors?.length) {
      throw new Error(errBody.errors[0].message);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  const envelope = (await res.json()) as { data: T };
  return envelope.data;
}

export interface ClusterSelector {
  triggerRule: string;
  status: string;
}

export interface ClusterActionResult {
  triggerRule: string;
  status: string;
  /** Number of drafts transitioned by this call. */
  affected: number;
}

export async function approveDraftCluster(
  projectId: string,
  selector: ClusterSelector,
): Promise<ClusterActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/bulk/approve`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(selector),
  });
  return handle<ClusterActionResult>(res);
}

export async function skipDraftCluster(
  projectId: string,
  selector: ClusterSelector,
): Promise<ClusterActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/bulk/skip`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify(selector),
  });
  return handle<ClusterActionResult>(res);
}

export async function postponeDraftCluster(
  projectId: string,
  selector: ClusterSelector,
  hours: 1 | 2 | 3 | 4 | 8 | 24,
): Promise<ClusterActionResult> {
  const res = await fetch(`${API_URL}/projects/${projectId}/drafts/bulk/postpone`, {
    method: 'POST',
    credentials: 'include',
    headers: makeHeaders(),
    body: JSON.stringify({ ...selector, hours }),
  });
  return handle<ClusterActionResult>(res);
}
```

- [ ] **Step 3: Write the client test.** `cluster-actions-client.test.ts` (mirror `drafts-client.test.ts`'s `global.fetch` mocking — read it for the exact pattern; set `localStorage` token + a fake `fetch`):

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approveDraftCluster,
  skipDraftCluster,
  postponeDraftCluster,
} from './cluster-actions-client';

const PROJECT = 'proj-1';
const SELECTOR = { triggerRule: 'onboarding_stall', status: 'pending' };

function mockOk(data: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ data }),
  } as unknown as Response);
}

describe('cluster-actions-client', () => {
  beforeEach(() => {
    localStorage.setItem('arm.token', 't0ken');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('approveDraftCluster POSTs the selector and returns affected', async () => {
    const fetchMock = mockOk({ triggerRule: 'onboarding_stall', status: 'pending', affected: 174 });
    vi.stubGlobal('fetch', fetchMock);

    const res = await approveDraftCluster(PROJECT, SELECTOR);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/projects/proj-1/drafts/bulk/approve');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(SELECTOR);
    expect(res.affected).toBe(174);
  });

  it('skipDraftCluster POSTs to the skip route', async () => {
    const fetchMock = mockOk({ triggerRule: 'onboarding_stall', status: 'pending', affected: 5 });
    vi.stubGlobal('fetch', fetchMock);
    await skipDraftCluster(PROJECT, SELECTOR);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/drafts/bulk/skip');
  });

  it('postponeDraftCluster includes hours in the body', async () => {
    const fetchMock = mockOk({ triggerRule: 'onboarding_stall', status: 'pending', affected: 5 });
    vi.stubGlobal('fetch', fetchMock);
    await postponeDraftCluster(PROJECT, SELECTOR, 4);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ ...SELECTOR, hours: 4 });
  });

  it('throws the API error message on a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({ errors: [{ code: 'invalid_transition', message: 'nope' }] }),
      } as unknown as Response),
    );
    await expect(approveDraftCluster(PROJECT, SELECTOR)).rejects.toThrow('nope');
  });
});
```

- [ ] **Step 4: Add the query key.** In `query-keys.ts`, mirror `draftCounts`:

```ts
  clusterCounts: (projectId: string) => ['drafts', projectId, 'cluster-counts'] as const,
```
(Place it next to the existing `draftCounts` key. Keeping the `['drafts', projectId, …]` prefix means the existing `invalidateQueries({ queryKey: qk.drafts(projectId) })` after a mutation also reconciles cluster counts.)

- [ ] **Step 5: Add `useClusterCounts`.** In `lib/hooks/drafts.ts`, after `useDraftCounts`:

```ts
import { listClusterCounts } from '@/lib/drafts-client';
// ... (add to the existing import from '@/lib/drafts-client')

/**
 * Per (triggerRule, status) counts — the true cohort total behind each queue
 * cluster card. Same 10s cadence as the list/badge queries.
 */
export function useClusterCounts(
  projectId: string | null,
  refetchInterval: number | false = QUEUE_POLL_MS,
) {
  return useQuery({
    queryKey: qk.clusterCounts(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useClusterCounts called without projectId');
      return listClusterCounts(projectId);
    },
    enabled: projectId !== null,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}
```
(Add `listClusterCounts` to the existing `import { ... } from '@/lib/drafts-client'` statement rather than a duplicate import.)

- [ ] **Step 6: Run tests + typecheck + commit.**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/lib/cluster-actions-client.test.ts`
Expected: PASS (4 tests).
Run: `pnpm turbo check-types --filter=@ai-revenue-manager/web` → clean.

```bash
git add apps/web/src/lib/cluster-actions-client.ts apps/web/src/lib/cluster-actions-client.test.ts apps/web/src/lib/drafts-client.ts apps/web/src/lib/query-keys.ts apps/web/src/lib/hooks/drafts.ts
git commit -m "feat(web): cluster bulk-action client, cluster-counts client + hook"
```

---

## Task 4: Frontend — ClusterCard cohort-wide bulk path

**Files:**
- Modify: `apps/web/src/components/cluster-card.tsx`
- Test: `apps/web/src/components/cluster-card.test.tsx`

The card gains two optional props. When `bulkSelector` is provided, bulk buttons call the new server endpoints (one round-trip, acts on the whole cohort) and labels use `cohortTotal`. When absent (escalated tab), behavior is unchanged (per-draft loop over loaded `drafts`, labels use loaded `count`).

- [ ] **Step 1: Write the failing test.** Add to `cluster-card.test.tsx` (read the file first for its render harness — it likely wraps in a QueryClientProvider; reuse that). Mock the cluster client:

```ts
import { vi } from 'vitest';
import * as clusterClient from '@/lib/cluster-actions-client';

it('with bulkSelector + cohortTotal: labels show the true total and Approve all calls the server once', async () => {
  const approveSpy = vi
    .spyOn(clusterClient, 'approveDraftCluster')
    .mockResolvedValue({ triggerRule: 'onboarding_stall', status: 'pending', affected: 174 });
  const onBulkChange = vi.fn();

  renderClusterCard({
    drafts: makeDrafts(50, { triggerRule: 'onboarding_stall', status: 'pending' }),
    tab: 'pending',
    projectId: 'proj-1',
    cohortTotal: 174,
    bulkSelector: { triggerRule: 'onboarding_stall', status: 'pending' },
    onBulkChange,
  });

  // Label reflects the true cohort total, not the 50 loaded.
  expect(screen.getByRole('button', { name: /Approve all 174/ })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Approve all 174/ }));
  // Confirm dialog → confirm
  fireEvent.click(screen.getByRole('button', { name: /^Approve all 174$/ }));

  await waitFor(() => {
    expect(approveSpy).toHaveBeenCalledWith('proj-1', {
      triggerRule: 'onboarding_stall',
      status: 'pending',
    });
  });
  await waitFor(() => expect(onBulkChange).toHaveBeenCalled());
});

it('without bulkSelector (escalated tab): falls back to the per-draft loop over loaded drafts', async () => {
  const approveDraftSpy = vi.spyOn(draftsClient, 'approveDraft').mockResolvedValue({} as never);
  renderClusterCard({
    drafts: makeDrafts(3, { triggerRule: 'onboarding_stall', status: 'escalated' }),
    tab: 'escalated',
    projectId: 'proj-1',
    // no cohortTotal, no bulkSelector
  });
  // escalated tab shows Approve all (loaded count = 3)
  fireEvent.click(screen.getByRole('button', { name: /Approve all 3/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Approve all 3$/ }));
  await waitFor(() => expect(approveDraftSpy).toHaveBeenCalledTimes(3));
});
```
(Adjust `renderClusterCard` / `makeDrafts` / `draftsClient` to the helpers already present in the test file — read it and reuse. If the file builds drafts inline, follow that style.)

- [ ] **Step 2: Run it to confirm it fails.**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/cluster-card.test.tsx`
Expected: FAIL — `Approve all 174` not found (card still labels with loaded count) / props not honored.

- [ ] **Step 3: Implement the props + server path.** In `cluster-card.tsx`:

(a) Add imports:
```ts
import {
  approveDraftCluster,
  skipDraftCluster,
  postponeDraftCluster,
  type ClusterSelector,
} from '@/lib/cluster-actions-client';
```

(b) Extend `ClusterCardProps`:
```ts
  /** True cohort total for this (triggerRule, status), from cluster-counts.
   *  When > drafts.length the list is paginated and the bulk action should
   *  act on the whole cohort, not just the loaded page. Defaults to
   *  drafts.length when omitted (escalated tab / tests). */
  cohortTotal?: number;
  /** When provided, bulk actions hit the cohort-wide server endpoint with
   *  this selector (acts on EVERY matching draft). When omitted, the card
   *  loops the per-draft endpoints over the loaded `drafts` (legacy path,
   *  used by the escalated tab whose cluster key includes a normalized
   *  reason that has no clean server selector). */
  bulkSelector?: ClusterSelector | null;
```

(c) In the component body, derive the display total + path flag (after the existing `const count = drafts.length;`):
```ts
  const total = cohortTotal ?? count;
  const serverBulk = bulkSelector != null;
```
And destructure the new props in the function signature.

(d) Rewrite the three `run*All` functions to branch:
```ts
  async function runApproveAll(): Promise<void> {
    setBusy('approve');
    setError(null);
    try {
      if (serverBulk && bulkSelector) {
        await approveDraftCluster(projectId, bulkSelector);
      } else {
        const failures: string[] = [];
        for (const d of drafts) {
          try {
            await approveDraft(d.id);
          } catch (err) {
            failures.push(`${d.id.slice(0, 8)}: ${err instanceof Error ? err.message : 'failed'}`);
          }
        }
        if (failures.length > 0) {
          setError(`${failures.length} of ${drafts.length} failed. First: ${failures[0]}`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk approve failed.');
    } finally {
      setConfirmApprove(false);
      setBusy(null);
      onBulkChange?.();
    }
  }
```
Apply the identical branch shape to `runSkipAll` (server: `skipDraftCluster(projectId, bulkSelector)`; loop: `skipDraft(d.id)`) and `runPostponeAll` (server: `postponeDraftCluster(projectId, bulkSelector, postponeHours)`; loop: `postponeDraft(d.id, postponeHours)`). Keep the existing `setConfirmSkip(false)` / `setPostponeOpen(false)` resets in their respective `finally` blocks.

(e) Replace every user-facing `{count}` that denotes the action's scope with `{total}`: the header `Pill` (`{total} drafts`), `Approve all {total}`, `Skip all {total}`, the confirm-dialog titles/bodies (`Approve {total} drafts?`, `Skip {total} drafts?`, `Postpone {total} drafts`), and the confirm buttons (`Approve all {total}`, `Skip all {total}`). **Leave the expander** as the loaded count so it doesn't lie about how many rows expand: `` `Show all ${count} ▾` `` → relabel to `` `Show ${count} loaded ▾` `` when `total > count`, else `` `Show all ${count} ▾` ``. Concretely:
```tsx
{expanded ? 'Hide rows ▴' : total > count ? `Show ${count} loaded ▾` : `Show all ${count} ▾`}
```
(f) When `total > count`, add a one-line note under the summary so the founder knows the bulk reaches further than the visible rows:
```tsx
{total > count && (
  <p className="text-[12px] text-charcoal-soft mt-0.5">
    {count} of {total} loaded — bulk actions apply to all {total}.
  </p>
)}
```

- [ ] **Step 4: Run the test to confirm it passes.**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/cluster-card.test.tsx`
Expected: PASS (existing tests + the 2 new ones).

- [ ] **Step 5: Typecheck + commit.**

Run: `pnpm turbo check-types --filter=@ai-revenue-manager/web` → clean.

```bash
git add apps/web/src/components/cluster-card.tsx apps/web/src/components/cluster-card.test.tsx
git commit -m "feat(web): ClusterCard acts on the whole cohort via the bulk endpoint"
```

---

## Task 5: Frontend — queue wiring + honest labels + un-hide Load more

**Files:**
- Modify: `apps/web/src/routes/projects/queue.tsx`
- Test: `apps/web/src/routes/projects/queue.test.tsx`

- [ ] **Step 1: Write the failing tests.** Add to `queue.test.tsx` (read it for the render harness + how it mocks the draft hooks/clients — it likely mocks `@/lib/hooks/drafts` or `@/lib/drafts-client`; reuse that). Two behaviors:

```ts
it('cluster card shows the true cohort total from cluster-counts, not the loaded page size', async () => {
  // Arrange: pending tab, 50 loaded drafts all onboarding_stall, cluster-counts says 174.
  // (Wire the mock for useClusterCounts / listClusterCounts to return
  //  [{ triggerRule: 'onboarding_stall', status: 'pending', count: 174 }]
  //  and the infinite list to return one page of 50.)
  renderQueue(/* ...pending tab... */);
  expect(await screen.findByRole('button', { name: /Approve all 174/ })).toBeTruthy();
});

it('keeps Load more visible when a trigger filter is active and more pages exist', async () => {
  // Arrange: a trigger filter applied, hasNextPage = true.
  renderQueue(/* ...with triggerFilter set + hasNextPage... */);
  expect(screen.getByRole('button', { name: /Load more/ })).toBeTruthy();
});
```
(Match the existing test file's mocking approach exactly — if it stubs the hooks module, extend the stub with `useClusterCounts`. If genuinely blocked on the harness shape, report it rather than guessing.)

- [ ] **Step 2: Run them to confirm they fail.**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/projects/queue.test.tsx`
Expected: FAIL — label shows 50; Load more hidden under filter.

- [ ] **Step 3: Wire `useClusterCounts` + build the count map.** In `queue.tsx`:

(a) Add to the hooks import from `@/lib/hooks/drafts`: `useClusterCounts`. Call it near the other queries (~line 1056):
```ts
  const clusterCountsQuery = useClusterCounts(projectId);
```
(b) Build a lookup map keyed `` `${triggerRule}|${status}` ``:
```ts
  const clusterCountMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of clusterCountsQuery.data ?? []) m.set(`${c.triggerRule}|${c.status}`, c.count);
    return m;
  }, [clusterCountsQuery.data]);
```

- [ ] **Step 4: Honest `activeTotal` under a trigger filter.** Replace the existing line (~1133):
```ts
  const activeTotal = triggerFilter === null ? totalsByTab[activeTab] : activeDrafts.length;
```
with (the active tab name equals the draft status, so the cluster-count key is `` `${triggerFilter}|${activeTab}` ``):
```ts
  const activeTotal =
    triggerFilter === null
      ? totalsByTab[activeTab]
      : (clusterCountMap.get(`${triggerFilter}|${activeTab}`) ?? activeDrafts.length);
```

- [ ] **Step 5: Pass `cohortTotal` + `bulkSelector` to ClusterCard.** In the render (~1392), update the `ClusterCard` usage:
```tsx
            if (group.kind === 'cluster') {
              const exemplar = group.drafts[0];
              return (
                <ClusterCard
                  key={`cluster-${group.key}`}
                  drafts={group.drafts}
                  tab={activeTab}
                  projectId={projectId ?? ''}
                  domainVerified={domainVerified}
                  cohortTotal={clusterCountMap.get(group.key) ?? group.drafts.length}
                  bulkSelector={
                    activeTab === 'escalated'
                      ? null
                      : { triggerRule: exemplar.triggerRule, status: exemplar.status }
                  }
                  onBulkChange={invalidateQueue}
                  onSingleUpdate={invalidateQueue}
                />
              );
            }
```
(On non-escalated tabs `group.key` is exactly `` `${triggerRule}|${status}` `` so it hits the map. On the escalated tab the key carries a reason suffix → map miss → `cohortTotal` falls back to loaded count and `bulkSelector` is null → legacy loop. Correct.)

- [ ] **Step 6: Un-hide Load more under a trigger filter.** Replace the gate (~1422):
```tsx
          {triggerFilter === null && draftsQuery.hasNextPage && (
```
with:
```tsx
          {draftsQuery.hasNextPage && (
```
(The wrapping `activeTotal > activeDrafts.length` condition now reflects the filtered cohort total from Step 4, so the "Showing X of Y" line is honest under a filter too. `fetchNextPage` loads more pages; the filter re-applies client-side as they arrive.)

- [ ] **Step 7: Run the tests to confirm they pass + full web suite + build.**

Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/routes/projects/queue.test.tsx` → PASS.
Run: `pnpm --filter @ai-revenue-manager/web exec vitest run` → all green.
Run: `pnpm turbo check-types --filter=@ai-revenue-manager/web` → clean.
Run: `pnpm turbo build --filter=@ai-revenue-manager/web` → clean.

- [ ] **Step 8: Commit.**

```bash
git add apps/web/src/routes/projects/queue.tsx apps/web/src/routes/projects/queue.test.tsx
git commit -m "feat(web): queue clusters act cohort-wide; honest totals + Load more under filter"
```

---

## Task 6: End-to-end verification + final review

- [ ] **Step 1: Full backend + frontend gates.**

Run:
```
cd services/api && pnpm exec jest src/modules/drafts
pnpm turbo check-types --filter=@ai-revenue-manager/api --filter=@ai-revenue-manager/web
pnpm --filter @ai-revenue-manager/web exec vitest run
pnpm turbo build --filter=@ai-revenue-manager/web
```
All green.

- [ ] **Step 2: Manual smoke (the reported case).** With the dev stack running and the Vibereception project (174 pending `onboarding_stall`):
  - Open the queue Pending tab. The "Onboarding Stall" cluster header should read **174** (not 50), with the "50 of 174 loaded — bulk actions apply to all 174" note.
  - Click **Skip all 174** → confirm. Verify via DB that all 174 flipped:
    `docker exec ai-followups-postgres-1 psql -U ai_revenue_manager -d ai_revenue_manager_db -c "SELECT status, count(*) FROM drafts WHERE trigger_rule='onboarding_stall' GROUP BY status;"`
    Expected: `skipped | 174` (and `pending | 0`).
  - (Skip is reversible — the trigger regenerates on its next tick, so this is the safe action to smoke-test.)

- [ ] **Step 3: Final cross-cutting review.** Dispatch a final reviewer over the whole branch (`git diff main...feat/queue-cohort-bulk`) asserting: bulk approve/skip is status-only (no send bypass — DKIM/throttle/quiet-hours still enforced by the cron); ownership asserted on every new endpoint; per-draft and bulk allowed-status lists agree; envelopes + error codes match conventions; no `any`/floating promises; escalated-tab fallback preserved; CSV/wizard/cohort surfaces untouched.

---

## Self-Review Notes

- **Spec coverage:** (1) honest page-scoped labels → Task 4 step 3(e/f) + Task 5 steps 4 & 6 (Load more under filter). (2) server-side bulk by `(project, triggerRule, status)` → Task 2; reuse of per-draft guards → `APPROVE_SOURCE`/`SKIP_SOURCE`/`POSTPONE_SOURCE` mirror `drafts.service.ts`; "modeled on explicit-cohort endpoints" → structure copied from `CohortActionsService`/`CohortActionsController`/`cohort-actions-client.ts`. True totals for labels → Task 1 (cluster-counts) + Task 3 + Task 5.
- **Type consistency:** `ClusterActionResult { triggerRule, status, affected }` is identical in service (Task 2) and client (Task 3). `ClusterSelector { triggerRule, status }` shared name in client + ClusterCard prop. `BulkClusterActionDto` / `BulkClusterPostponeDto` names match across DTO/service/controller. `cohortTotal` + `bulkSelector` prop names match between ClusterCard (Task 4) and queue.tsx (Task 5). `qk.clusterCounts` used in both the hook (Task 3) and implicitly invalidated via the `qk.drafts` prefix.
- **Guard parity:** bulk approve allows `pending|edited|escalated|postponed` (per-draft approve allows `pending|edited|escalated`; the extra `postponed` matches the cohort-approve variant and is intentional — a postponed cluster can be approved). Skip/postpone source sets copied verbatim from the per-draft lists.
- **No new send path:** approve/skip are pure `updateMany` status flips; postpone only moves `deadlineAt`. The deadline cron remains the sole sender and keeps enforcing DKIM/throttle/quiet-hours. Documented in the service header + Task 6 review checklist.
