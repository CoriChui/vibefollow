/**
 * MonthlyUsageService unit tests.
 *
 * Covers:
 *  - Timezone-aware month boundary math (project tz used to derive yearMonth)
 *  - Correct counter computation per project
 *  - Idempotent upsert — calling recompute twice with same values updates in place
 *
 * All dependencies (PrismaService) are mocked — no real DB or Redis connections.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { MonthlyUsageService } from './monthly-usage.service.js';
import { PrismaService } from '../../database/prisma.service.js';

// ── Constants ────────────────────────────────────────────────────────────────

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const USAGE_ID = '00000000-0000-4000-8000-000000000002';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeMonthlyUsageRow(yearMonth: string) {
  return {
    id: USAGE_ID,
    projectId: PROJECT_ID,
    yearMonth,
    emailsSent: 5,
    draftsQueued: 10,
    repliesReceived: 2,
    activeNurturedUsers: 3,
    recomputedAt: new Date(),
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('MonthlyUsageService', () => {
  let service: MonthlyUsageService;
  let mockPrisma: {
    project: {
      findUniqueOrThrow: jest.Mock;
    };
    emailSendLog: {
      count: jest.Mock;
      groupBy: jest.Mock;
    };
    draft: {
      count: jest.Mock;
    };
    reply: {
      count: jest.Mock;
    };
    trackedUser: {
      count: jest.Mock;
    };
    monthlyUsage: {
      upsert: jest.Mock;
      findUnique: jest.Mock;
    };
  };

  beforeEach(async () => {
    mockPrisma = {
      project: {
        findUniqueOrThrow: jest.fn(),
      },
      emailSendLog: {
        count: jest.fn().mockResolvedValue(5),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      draft: {
        count: jest.fn().mockResolvedValue(10),
      },
      reply: {
        count: jest.fn().mockResolvedValue(2),
      },
      trackedUser: {
        count: jest.fn().mockResolvedValue(3),
      },
      monthlyUsage: {
        upsert: jest.fn(),
        findUnique: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [MonthlyUsageService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get<MonthlyUsageService>(MonthlyUsageService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ── recomputeForProject ───────────────────────────────────────────────────

  describe('recomputeForProject', () => {
    it('uses project timezone to compute yearMonth', async () => {
      // Project timezone is America/New_York. Mock "now" via the DB call result.
      // We verify the yearMonth written to the upsert is derived from project tz.
      mockPrisma.project.findUniqueOrThrow.mockResolvedValue({ timezone: 'America/New_York' });

      const now = DateTime.utc().setZone('America/New_York');
      const expectedYearMonth = now.toFormat('yyyy-MM');

      const fakeRow = makeMonthlyUsageRow(expectedYearMonth);
      mockPrisma.monthlyUsage.upsert.mockResolvedValue(fakeRow);

      await service.recomputeForProject(PROJECT_ID);

      expect(mockPrisma.monthlyUsage.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            projectId_yearMonth: { projectId: PROJECT_ID, yearMonth: expectedYearMonth },
          },
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          create: expect.objectContaining({ yearMonth: expectedYearMonth }),
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          update: expect.objectContaining({ emailsSent: 5, draftsQueued: 10, repliesReceived: 2 }),
        }),
      );
    });

    it('passes correct date range to count queries (month boundaries in project tz)', async () => {
      mockPrisma.project.findUniqueOrThrow.mockResolvedValue({ timezone: 'Asia/Tokyo' });

      const now = DateTime.utc().setZone('Asia/Tokyo');
      const monthStart = now.startOf('month');
      const monthEnd = monthStart.plus({ months: 1 });

      mockPrisma.monthlyUsage.upsert.mockResolvedValue(
        makeMonthlyUsageRow(now.toFormat('yyyy-MM')),
      );

      await service.recomputeForProject(PROJECT_ID);

      // All three count queries should use the same month boundary
      expect(mockPrisma.emailSendLog.count).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          where: expect.objectContaining({
            projectId: PROJECT_ID,
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            sentAt: expect.objectContaining({
              gte: monthStart.toJSDate(),
              lt: monthEnd.toJSDate(),
            }),
          }),
        }),
      );

      expect(mockPrisma.draft.count).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          where: expect.objectContaining({
            projectId: PROJECT_ID,
          }),
        }),
      );

      expect(mockPrisma.reply.count).toHaveBeenCalledWith(
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          where: expect.objectContaining({
            projectId: PROJECT_ID,
          }),
        }),
      );
    });

    it('sets recomputedAt on the upserted row', async () => {
      mockPrisma.project.findUniqueOrThrow.mockResolvedValue({ timezone: 'UTC' });

      const before = new Date();
      mockPrisma.monthlyUsage.upsert.mockResolvedValue(
        makeMonthlyUsageRow(DateTime.utc().toFormat('yyyy-MM')),
      );

      await service.recomputeForProject(PROJECT_ID);

      const call = mockPrisma.monthlyUsage.upsert.mock.calls[0] as [
        {
          create: { recomputedAt: Date };
          update: { recomputedAt: Date };
        },
      ];
      const after = new Date();

      expect(call[0].create.recomputedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(call[0].create.recomputedAt.getTime()).toBeLessThanOrEqual(after.getTime());
      expect(call[0].update.recomputedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    });

    it('idempotent upsert — second call updates the existing row in place', async () => {
      mockPrisma.project.findUniqueOrThrow.mockResolvedValue({ timezone: 'UTC' });
      const yearMonth = DateTime.utc().toFormat('yyyy-MM');
      mockPrisma.monthlyUsage.upsert.mockResolvedValue(makeMonthlyUsageRow(yearMonth));

      await service.recomputeForProject(PROJECT_ID);
      await service.recomputeForProject(PROJECT_ID);

      // Both calls should hit upsert with the same where clause
      expect(mockPrisma.monthlyUsage.upsert).toHaveBeenCalledTimes(2);
      const [firstCall, secondCall] = mockPrisma.monthlyUsage.upsert.mock.calls as [
        [{ where: { projectId_yearMonth: { projectId: string; yearMonth: string } } }],
        [{ where: { projectId_yearMonth: { projectId: string; yearMonth: string } } }],
      ];
      expect(firstCall[0].where).toEqual(secondCall[0].where);
    });
  });

  // ── getRollup ─────────────────────────────────────────────────────────────

  describe('getRollup', () => {
    it('returns the existing row when found, with sender-quality augmentation', async () => {
      mockPrisma.project.findUniqueOrThrow.mockResolvedValue({ timezone: 'UTC' });
      const row = makeMonthlyUsageRow('2026-03');
      mockPrisma.monthlyUsage.findUnique.mockResolvedValue(row);

      const result = await service.getRollup(PROJECT_ID, '2026-03');

      // The base row fields are preserved verbatim; senderQuality is computed
      // live from email_send_logs (groupBy mock returns []) and surfaces as
      // a sibling object on the rollup.
      expect(result).toMatchObject(row);
      expect(result.senderQuality).toEqual({
        bouncedCount: 0,
        complainedCount: 0,
        bounceRate: 0,
        complaintRate: 0,
      });
    });

    it('returns synthetic zero rollup when no row exists', async () => {
      mockPrisma.project.findUniqueOrThrow.mockResolvedValue({ timezone: 'UTC' });
      mockPrisma.monthlyUsage.findUnique.mockResolvedValue(null);

      const result = await service.getRollup(PROJECT_ID, '2026-03');

      expect(result).toMatchObject({
        id: null,
        projectId: PROJECT_ID,
        yearMonth: '2026-03',
        emailsSent: 0,
        draftsQueued: 0,
        repliesReceived: 0,
        recomputedAt: null,
      });
    });

    it('defaults to current month in project timezone when yearMonth is omitted', async () => {
      mockPrisma.project.findUniqueOrThrow.mockResolvedValue({ timezone: 'Asia/Tokyo' });

      const expectedYearMonth = DateTime.utc().setZone('Asia/Tokyo').toFormat('yyyy-MM');
      mockPrisma.monthlyUsage.findUnique.mockResolvedValue(null);

      await service.getRollup(PROJECT_ID);

      expect(mockPrisma.monthlyUsage.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            projectId_yearMonth: { projectId: PROJECT_ID, yearMonth: expectedYearMonth },
          },
        }),
      );
    });
  });
});
