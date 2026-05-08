/* eslint-disable @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await */
/**
 * TrackedUsersService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { LifecycleStage } from '@prisma/client';
import { TrackedUsersService } from './tracked-users.service.js';
import { PrismaService } from '../../database/prisma.service.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makePrismaMock() {
  return {
    trackedUser: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
  };
}

function makeTrackedUserRow(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    id: 'tu-1',
    projectId: 'project-1',
    externalUserId: 'ext-001',
    email: 'user@example.com',
    timezone: null,
    traits: {},
    lifecycleStage: LifecycleStage.onboarding,
    engagementScore: 0,
    manuallyDisabled: false,
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    lastEventAt: null,
    negativelyRepliedAt: null,
    ...overrides,
  };
}

const projectId = 'project-1';

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('TrackedUsersService', () => {
  let service: TrackedUsersService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let audiencesMock: { applyAudienceToWhere: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    audiencesMock = {
      applyAudienceToWhere: jest.fn(async (_pid, _aid, baseWhere) => baseWhere),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrackedUsersService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: (await import('../audiences/audiences.service.js')).AudiencesService,
          useValue: audiencesMock,
        },
      ],
    }).compile();

    service = module.get<TrackedUsersService>(TrackedUsersService);
  });

  // ── listForProject ─────────────────────────────────────────────────────────

  describe('listForProject', () => {
    it('returns data and total for a project', async () => {
      const users = [makeTrackedUserRow(), makeTrackedUserRow({ id: 'tu-2' })];
      prisma.trackedUser.findMany.mockResolvedValue(users);
      prisma.trackedUser.count.mockResolvedValue(2);

      const result = await service.listForProject(projectId, { offset: 0, limit: 50 });

      expect(result.data).toHaveLength(2);
      expect(result.total).toBe(2);
    });

    it('filters by lifecycleStage when provided', async () => {
      const users = [makeTrackedUserRow({ lifecycleStage: LifecycleStage.activated })];
      prisma.trackedUser.findMany.mockResolvedValue(users);
      prisma.trackedUser.count.mockResolvedValue(1);

      await service.listForProject(projectId, {
        lifecycleStage: LifecycleStage.activated,
        offset: 0,
        limit: 50,
      });

      const findManyCalls = prisma.trackedUser.findMany.mock.calls as Array<
        [{ where: { lifecycleStage?: LifecycleStage } }]
      >;
      expect(findManyCalls[0][0].where.lifecycleStage).toBe(LifecycleStage.activated);
    });

    it('does not include lifecycleStage filter when not provided', async () => {
      prisma.trackedUser.findMany.mockResolvedValue([]);
      prisma.trackedUser.count.mockResolvedValue(0);

      await service.listForProject(projectId, { offset: 0, limit: 50 });

      const findManyCalls = prisma.trackedUser.findMany.mock.calls as Array<
        [{ where: Record<string, unknown> }]
      >;
      expect(findManyCalls[0][0].where).not.toHaveProperty('lifecycleStage');
    });

    it('applies search filter on email when search is provided', async () => {
      prisma.trackedUser.findMany.mockResolvedValue([]);
      prisma.trackedUser.count.mockResolvedValue(0);

      await service.listForProject(projectId, { offset: 0, limit: 50, search: 'acme' });

      const findManyCalls = prisma.trackedUser.findMany.mock.calls as Array<
        [{ where: { email?: { contains: string; mode: string } } }]
      >;
      expect(findManyCalls[0][0].where.email).toBeDefined();
      expect(findManyCalls[0][0].where.email?.contains).toBe('acme');
      expect(findManyCalls[0][0].where.email?.mode).toBe('insensitive');
    });

    it('does not apply search filter when search is empty string', async () => {
      prisma.trackedUser.findMany.mockResolvedValue([]);
      prisma.trackedUser.count.mockResolvedValue(0);

      await service.listForProject(projectId, { offset: 0, limit: 50, search: '' });

      const findManyCalls = prisma.trackedUser.findMany.mock.calls as Array<
        [{ where: Record<string, unknown> }]
      >;
      expect(findManyCalls[0][0].where).not.toHaveProperty('email');
    });

    it('applies pagination: skip = offset, take = limit', async () => {
      prisma.trackedUser.findMany.mockResolvedValue([]);
      prisma.trackedUser.count.mockResolvedValue(0);

      await service.listForProject(projectId, { offset: 25, limit: 10 });

      const findManyCalls = prisma.trackedUser.findMany.mock.calls as Array<
        [{ skip: number; take: number }]
      >;
      expect(findManyCalls[0][0].skip).toBe(25);
      expect(findManyCalls[0][0].take).toBe(10);
    });

    it('counts with the same where clause as findMany', async () => {
      prisma.trackedUser.findMany.mockResolvedValue([]);
      prisma.trackedUser.count.mockResolvedValue(0);

      await service.listForProject(projectId, {
        lifecycleStage: LifecycleStage.at_risk,
        offset: 0,
        limit: 50,
      });

      const countCalls = prisma.trackedUser.count.mock.calls as Array<
        [{ where: { lifecycleStage?: LifecycleStage } }]
      >;
      expect(countCalls[0][0].where.lifecycleStage).toBe(LifecycleStage.at_risk);
    });
  });
});
