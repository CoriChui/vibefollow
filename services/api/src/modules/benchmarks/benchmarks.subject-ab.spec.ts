// Focused spec for BenchmarksService.subjectAbSummary — the A/B variant
// open-rate aggregation. Mocks prisma.emailSendLog.groupBy and verifies
// the rate math, winner declaration, and sample-size guard.

process.env.DATABASE_URL = 'postgresql://x:y@localhost:5432/x';
process.env.JWT_SECRET = 'a'.repeat(32);
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OPENAI_API_KEY = 'sk-test';
process.env.ENCRYPTION_KEY = '0'.repeat(64);
process.env.CONFIRMATION_HMAC_SECRET = '0'.repeat(32);

import { BenchmarksService } from './benchmarks.service.js';
import type { PrismaService } from '../../database/prisma.service.js';

type GroupRow = { subjectVariant: 'A' | 'B'; status: string; _count: number };

function makePrisma(rows: GroupRow[]): PrismaService {
  return {
    project: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
    },
    emailSendLog: {
      groupBy: jest.fn().mockResolvedValue(rows),
    },
  } as unknown as PrismaService;
}

describe('BenchmarksService.subjectAbSummary', () => {
  it('returns zero arms when no A/B sends exist', async () => {
    const svc = new BenchmarksService(makePrisma([]));
    const result = await svc.subjectAbSummary('p1', '30d');
    expect(result.variantA.total).toBe(0);
    expect(result.variantB.total).toBe(0);
    expect(result.variantA.openRate).toBeNull();
    expect(result.variantB.openRate).toBeNull();
    expect(result.winner).toBeNull();
  });

  it('hides openRate when sample size < 10', async () => {
    const svc = new BenchmarksService(
      makePrisma([
        { subjectVariant: 'A', status: 'sent', _count: 5 },
        { subjectVariant: 'A', status: 'opened', _count: 2 },
        { subjectVariant: 'B', status: 'sent', _count: 5 },
        { subjectVariant: 'B', status: 'opened', _count: 3 },
      ]),
    );
    const r = await svc.subjectAbSummary('p1', '30d');
    expect(r.variantA.total).toBe(7);
    expect(r.variantB.total).toBe(8);
    expect(r.variantA.openRate).toBeNull();
    expect(r.variantB.openRate).toBeNull();
    expect(r.winner).toBeNull();
  });

  it('computes open rate excluding bounces, and declares a winner when >2pp gap', async () => {
    const svc = new BenchmarksService(
      makePrisma([
        { subjectVariant: 'A', status: 'sent', _count: 60 },
        { subjectVariant: 'A', status: 'opened', _count: 30 },
        { subjectVariant: 'A', status: 'bounced', _count: 10 },
        { subjectVariant: 'B', status: 'sent', _count: 80 },
        { subjectVariant: 'B', status: 'opened', _count: 15 },
        { subjectVariant: 'B', status: 'bounced', _count: 5 },
      ]),
    );
    const r = await svc.subjectAbSummary('p1', '30d');
    // A: total 100, bounced 10 → denom 90; opens 30 → 33.3%
    expect(r.variantA.openRate).toBeCloseTo(33.3, 1);
    // B: total 100, bounced 5 → denom 95; opens 15 → 15.8%
    expect(r.variantB.openRate).toBeCloseTo(15.8, 1);
    expect(r.winner).toBe('A');
  });

  it('declares "tie" when the gap is ≤ 2pp', async () => {
    const svc = new BenchmarksService(
      makePrisma([
        { subjectVariant: 'A', status: 'sent', _count: 80 },
        { subjectVariant: 'A', status: 'opened', _count: 20 },
        { subjectVariant: 'B', status: 'sent', _count: 80 },
        { subjectVariant: 'B', status: 'opened', _count: 21 },
      ]),
    );
    const r = await svc.subjectAbSummary('p1', '30d');
    // A: opened 20 / total 100 → 20.0%
    expect(r.variantA.openRate).toBeCloseTo(20.0, 1);
    // B: opened 21 / total 101 → 20.79%
    expect(r.variantB.openRate).toBeCloseTo(20.8, 1);
    expect(r.winner).toBe('tie');
  });

  it('classifies clicked as opened', async () => {
    const svc = new BenchmarksService(
      makePrisma([
        { subjectVariant: 'A', status: 'sent', _count: 100 },
        { subjectVariant: 'A', status: 'clicked', _count: 25 },
      ]),
    );
    const r = await svc.subjectAbSummary('p1', '30d');
    expect(r.variantA.opened).toBe(25);
    expect(r.variantA.openRate).toBeCloseTo(20.0, 1); // 25/(125-0)*100
  });

  it('skips NULL subject_variant rows in the where clause', async () => {
    // The groupBy mock here just returns A/B rows; the test enforces the
    // service passed `subjectVariant: { not: null }` to prisma.
    type GroupByArg = { where: { subjectVariant: { not: null } } };
    const groupBy = jest.fn<Promise<GroupRow[]>, [GroupByArg]>().mockResolvedValue([]);
    const prisma = {
      project: { findUniqueOrThrow: jest.fn().mockResolvedValue({ timezone: 'UTC' }) },
      emailSendLog: { groupBy },
    } as unknown as PrismaService;
    const svc = new BenchmarksService(prisma);
    await svc.subjectAbSummary('p1', '30d');
    const firstCall = groupBy.mock.calls[0];
    expect(firstCall).toBeDefined();
    expect(firstCall[0].where.subjectVariant).toEqual({ not: null });
  });
});
