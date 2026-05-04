/**
 * Unit tests for AudiencesService.
 * Prisma, ProjectsService, and AgentActionWriter are mocked.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { ConflictException, NotFoundException } from '@nestjs/common';
import { AudiencesService } from './audiences.service.js';
import type { ProjectsService } from '../projects/projects.service.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const NOW = new Date('2026-05-04T12:00:00.000Z');
const PROJECT_ID = 'project-uuid-1';
const FOUNDER_ID = 'founder-uuid-1';
const AUDIENCE_ID = 'audience-uuid-1';

const VALID_PREDICATE = { lifecycleStage: { eq: 'trial' } };
const NO_INDEX_PREDICATE = { traits: { plan: { eq: 'free' } } };
const INVALID_PREDICATE = { unknownField: { eq: 'x' } };

function makeAudienceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: AUDIENCE_ID,
    projectId: PROJECT_ID,
    name: 'Trial Users',
    predicateJson: VALID_PREDICATE,
    cachedCount: null,
    cachedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeProjectsService(throws = false) {
  return {
    getOwned: throws
      ? jest.fn().mockRejectedValue(new NotFoundException('Project not found'))
      : jest.fn().mockResolvedValue({ id: PROJECT_ID }),
  } as unknown as ProjectsService;
}

function makeAgentActionWriter(overrides: Record<string, unknown> = {}) {
  return {
    execute: jest.fn().mockImplementation(async (opts: Record<string, unknown>) => {
      const before = await (opts.beforeStateLoader as () => Promise<unknown>)();
      const after = await (opts.mutator as (tx: unknown, b: unknown) => Promise<unknown>)(
        makePrismaClient(),
        before,
      );
      return { before, after, agentActionId: 'action-uuid-1' };
    }),
    ...overrides,
  };
}

interface PrismaOverrides {
  audience?: Record<string, unknown>;
  trackedUser?: Record<string, unknown>;
  triggerRuleConfig?: Record<string, unknown>;
}

function makePrismaClient(overrides: PrismaOverrides = {}) {
  return {
    audience: {
      create: jest.fn().mockResolvedValue(makeAudienceRow()),
      findUnique: jest.fn().mockResolvedValue(makeAudienceRow()),
      findUniqueOrThrow: jest.fn().mockResolvedValue(makeAudienceRow()),
      findMany: jest.fn().mockResolvedValue([makeAudienceRow()]),
      update: jest.fn().mockResolvedValue(makeAudienceRow({ cachedCount: 5, cachedAt: NOW })),
      delete: jest.fn().mockResolvedValue({}),
      ...(overrides.audience ?? {}),
    },
    trackedUser: {
      count: jest.fn().mockResolvedValue(42),
      ...(overrides.trackedUser ?? {}),
    },
    triggerRuleConfig: {
      findFirst: jest.fn().mockResolvedValue(null),
      ...(overrides.triggerRuleConfig ?? {}),
    },
    $transaction: jest
      .fn()
      .mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(makePrismaClient(overrides)),
      ),
  };
}

function makeService(prismaOverrides: PrismaOverrides = {}, projectThrows = false) {
  const prisma = makePrismaClient(prismaOverrides);
  const projects = makeProjectsService(projectThrows);
  const writer = makeAgentActionWriter();
  const svc = new AudiencesService(prisma as never, projects, writer as never);
  return { svc, prisma, projects, writer };
}

// ── create() ─────────────────────────────────────────────────────────────────

describe('AudiencesService.create', () => {
  it('persists audience row + calls inline recompute', async () => {
    const { svc, prisma } = makeService();

    const result = await svc.create({
      projectId: PROJECT_ID,
      founderId: FOUNDER_ID,
      name: 'Trial Users',
      predicateJson: VALID_PREDICATE,
    });

    expect(result).toMatchObject({ projectId: PROJECT_ID, name: 'Trial Users' });
    expect(prisma.audience.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: AUDIENCE_ID } }),
    );
  });

  it('throws 422 predicate_invalid on Zod schema failure', async () => {
    const { svc } = makeService();

    await expect(
      svc.create({
        projectId: PROJECT_ID,
        founderId: FOUNDER_ID,
        name: 'Bad',
        predicateJson: INVALID_PREDICATE,
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'predicate_invalid' },
    });
  });

  it('throws 400 predicate_no_index when no indexed field referenced', async () => {
    const { svc } = makeService();

    await expect(
      svc.create({
        projectId: PROJECT_ID,
        founderId: FOUNDER_ID,
        name: 'TraitsOnly',
        predicateJson: NO_INDEX_PREDICATE,
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'predicate_no_index' },
    });
  });

  it('propagates NotFoundException from project ownership check', async () => {
    const { svc } = makeService({}, true);

    await expect(
      svc.create({
        projectId: PROJECT_ID,
        founderId: FOUNDER_ID,
        name: 'x',
        predicateJson: VALID_PREDICATE,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

// ── list() ───────────────────────────────────────────────────────────────────

describe('AudiencesService.list', () => {
  it('returns rows ordered by createdAt desc', async () => {
    const { svc, prisma } = makeService();

    const result = await svc.list({ projectId: PROJECT_ID, founderId: FOUNDER_ID });

    expect(result).toHaveLength(1);
    expect(prisma.audience.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: PROJECT_ID }, orderBy: { createdAt: 'desc' } }),
    );
  });
});

// ── delete() ─────────────────────────────────────────────────────────────────

describe('AudiencesService.delete', () => {
  it('deletes the audience row', async () => {
    const { svc, prisma } = makeService();

    await svc.delete({ projectId: PROJECT_ID, founderId: FOUNDER_ID, audienceId: AUDIENCE_ID });

    expect(prisma.audience.delete).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: AUDIENCE_ID, projectId: PROJECT_ID } }),
    );
  });

  it('throws 409 in_use when enabled TriggerRuleConfig references this audience', async () => {
    const { svc } = makeService({
      triggerRuleConfig: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'rule-uuid-1', audienceId: AUDIENCE_ID, enabled: true }),
      },
    });

    await expect(
      svc.delete({ projectId: PROJECT_ID, founderId: FOUNDER_ID, audienceId: AUDIENCE_ID }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

// ── liveCount() ──────────────────────────────────────────────────────────────

describe('AudiencesService.liveCount', () => {
  it('returns live COUNT(*) bypassing cachedCount', async () => {
    const { svc, prisma } = makeService();

    const count = await svc.liveCount(PROJECT_ID, AUDIENCE_ID);

    expect(count).toBe(42);
    // Confirm trackedUser.count was called (not audience.cachedCount read)
    expect(prisma.trackedUser.count).toHaveBeenCalled();
    // cachedCount field never read
    expect(prisma.audience.update).not.toHaveBeenCalled();
  });
});

// ── applyAudienceToWhere() ───────────────────────────────────────────────────

describe('AudiencesService.applyAudienceToWhere', () => {
  it('composes compiled audience where with baseWhere via AND', async () => {
    const { svc } = makeService();

    const base = { AND: [{ manuallyDisabled: false }] };
    const result = await svc.applyAudienceToWhere(PROJECT_ID, AUDIENCE_ID, base);

    // Result should have AND array with the base clause plus the audience clauses
    expect(result).toHaveProperty('AND');
    expect((result.AND as unknown[]).length).toBeGreaterThan(1);
  });
});

// ── recompute() ──────────────────────────────────────────────────────────────

describe('AudiencesService.recompute', () => {
  it('updates cachedCount and cachedAt on the audience row', async () => {
    const { svc, prisma } = makeService();

    const result = await svc.recompute(AUDIENCE_ID);

    expect(result).toEqual({ count: 42 });
    expect(prisma.audience.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: AUDIENCE_ID },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ cachedCount: 42 }),
      }),
    );
  });
});
