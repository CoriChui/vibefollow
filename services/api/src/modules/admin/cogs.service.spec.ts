import { CogsService } from './cogs.service.js';
import type { PrismaService } from '../../database/prisma.service.js';

interface MockFounder {
  id: string;
  email: string;
  name: string | null;
  plan: 'trial' | 'startup' | 'growing' | 'scale' | 'enterprise';
}

interface MockProject {
  id: string;
  founderId: string;
}

interface Aggs {
  founders?: MockFounder[];
  projects?: MockProject[];
  draftAggs?: Array<{ projectId: string; _sum: { llmCostMicroUsd: number | null } }>;
  cohortAggs?: Array<{ projectId: string; _sum: { llmCostMicroUsd: number | null } }>;
  chatAggs?: Array<{ founderId: string; _sum: { totalCostMicroUsd: bigint | null } }>;
  monthlyUsage?: Array<{ activeNurturedUsers: number; project: { founderId: string } }>;
}

function makePrismaMock(a: Aggs = {}): PrismaService {
  return {
    founder: { findMany: jest.fn().mockResolvedValue(a.founders ?? []) },
    project: { findMany: jest.fn().mockResolvedValue(a.projects ?? []) },
    draft: { groupBy: jest.fn().mockResolvedValue(a.draftAggs ?? []) },
    cohortDraft: { groupBy: jest.fn().mockResolvedValue(a.cohortAggs ?? []) },
    chatSession: { groupBy: jest.fn().mockResolvedValue(a.chatAggs ?? []) },
    monthlyUsage: { findMany: jest.fn().mockResolvedValue(a.monthlyUsage ?? []) },
  } as unknown as PrismaService;
}

describe('CogsService.getCogs', () => {
  it('returns empty totals when no founders exist', async () => {
    const svc = new CogsService(makePrismaMock());
    const result = await svc.getCogs('2026-05');
    expect(result.yearMonth).toBe('2026-05');
    expect(result.rows).toEqual([]);
    expect(result.totals).toEqual({
      mrrUsd: 0,
      costUsd: 0,
      grossMarginUsd: 0,
      grossMarginPercent: null,
    });
  });

  it('throws on invalid yearMonth', async () => {
    const svc = new CogsService(
      makePrismaMock({ founders: [{ id: 'f1', email: 'a@x.com', name: 'A', plan: 'startup' }] }),
    );
    await expect(svc.getCogs('not-a-month')).rejects.toThrow();
  });

  it('rolls up cost across all three sources', async () => {
    const founder: MockFounder = { id: 'f1', email: 'a@x.com', name: 'Alice', plan: 'startup' };
    const project: MockProject = { id: 'p1', founderId: 'f1' };
    const svc = new CogsService(
      makePrismaMock({
        founders: [founder],
        projects: [project],
        draftAggs: [{ projectId: 'p1', _sum: { llmCostMicroUsd: 5_000_000 } }], // $5
        cohortAggs: [{ projectId: 'p1', _sum: { llmCostMicroUsd: 2_000_000 } }], // $2
        chatAggs: [{ founderId: 'f1', _sum: { totalCostMicroUsd: 3_000_000n } }], // $3
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0];
    expect(row.costUsd).toBe(10);
    expect(row.costBreakdownUsd).toEqual({ drafts: 5, cohortDrafts: 2, chat: 3 });
    expect(row.mrrUsd).toBe(49);
    expect(row.grossMarginUsd).toBe(39);
    expect(row.grossMarginPercent).toBe(80); // (49-10)/49 ≈ 79.6 → 80
  });

  it('sums multiple projects per founder', async () => {
    const founder: MockFounder = { id: 'f1', email: 'a@x.com', name: null, plan: 'growing' };
    const svc = new CogsService(
      makePrismaMock({
        founders: [founder],
        projects: [
          { id: 'p1', founderId: 'f1' },
          { id: 'p2', founderId: 'f1' },
        ],
        draftAggs: [
          { projectId: 'p1', _sum: { llmCostMicroUsd: 1_500_000 } },
          { projectId: 'p2', _sum: { llmCostMicroUsd: 2_500_000 } },
        ],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows[0].costBreakdownUsd.drafts).toBe(4); // 1.5 + 2.5
    expect(result.rows[0].mrrUsd).toBe(199); // growing
  });

  it('sorts founders by descending cost', async () => {
    const founders: MockFounder[] = [
      { id: 'low', email: 'low@x.com', name: 'L', plan: 'startup' },
      { id: 'high', email: 'high@x.com', name: 'H', plan: 'startup' },
      { id: 'mid', email: 'mid@x.com', name: 'M', plan: 'startup' },
    ];
    const svc = new CogsService(
      makePrismaMock({
        founders,
        projects: founders.map((f) => ({ id: 'p_' + f.id, founderId: f.id })),
        draftAggs: [
          { projectId: 'p_low', _sum: { llmCostMicroUsd: 1_000_000 } }, // $1
          { projectId: 'p_high', _sum: { llmCostMicroUsd: 50_000_000 } }, // $50
          { projectId: 'p_mid', _sum: { llmCostMicroUsd: 10_000_000 } }, // $10
        ],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows.map((r) => r.founderId)).toEqual(['high', 'mid', 'low']);
  });

  it('handles null _sum from groupBy (no rows in the bucket)', async () => {
    const svc = new CogsService(
      makePrismaMock({
        founders: [{ id: 'f1', email: 'a@x.com', name: null, plan: 'startup' }],
        projects: [{ id: 'p1', founderId: 'f1' }],
        draftAggs: [{ projectId: 'p1', _sum: { llmCostMicroUsd: null } }],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows[0].costUsd).toBe(0);
  });

  it('returns null margin for enterprise plan (custom-priced)', async () => {
    const svc = new CogsService(
      makePrismaMock({
        founders: [{ id: 'f1', email: 'big@x.com', name: 'Big', plan: 'enterprise' }],
        projects: [{ id: 'p1', founderId: 'f1' }],
        draftAggs: [{ projectId: 'p1', _sum: { llmCostMicroUsd: 100_000_000 } }], // $100
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows[0].mrrUsd).toBeNull();
    expect(result.rows[0].grossMarginUsd).toBeNull();
    expect(result.rows[0].grossMarginPercent).toBeNull();
    expect(result.rows[0].costUsd).toBe(100);
  });

  it('returns null margin% for trial plan (mrr is 0)', async () => {
    const svc = new CogsService(
      makePrismaMock({
        founders: [{ id: 'f1', email: 't@x.com', name: null, plan: 'trial' }],
        projects: [{ id: 'p1', founderId: 'f1' }],
        draftAggs: [{ projectId: 'p1', _sum: { llmCostMicroUsd: 5_000_000 } }],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows[0].mrrUsd).toBe(0);
    expect(result.rows[0].grossMarginUsd).toBe(-5);
    expect(result.rows[0].grossMarginPercent).toBeNull(); // mrr <= 0 → null
  });

  it('rolls up pooled active-nurtured-users', async () => {
    const svc = new CogsService(
      makePrismaMock({
        founders: [{ id: 'f1', email: 'a@x.com', name: null, plan: 'growing' }],
        projects: [
          { id: 'p1', founderId: 'f1' },
          { id: 'p2', founderId: 'f1' },
        ],
        monthlyUsage: [
          { activeNurturedUsers: 100, project: { founderId: 'f1' } },
          { activeNurturedUsers: 250, project: { founderId: 'f1' } },
        ],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows[0].activeNurturedUsers).toBe(350);
  });

  it('computes portfolio totals correctly', async () => {
    const svc = new CogsService(
      makePrismaMock({
        founders: [
          { id: 'f1', email: 'a@x.com', name: null, plan: 'startup' },
          { id: 'f2', email: 'b@x.com', name: null, plan: 'growing' },
        ],
        projects: [
          { id: 'p1', founderId: 'f1' },
          { id: 'p2', founderId: 'f2' },
        ],
        draftAggs: [
          { projectId: 'p1', _sum: { llmCostMicroUsd: 10_000_000 } }, // $10
          { projectId: 'p2', _sum: { llmCostMicroUsd: 50_000_000 } }, // $50
        ],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.totals.mrrUsd).toBe(248); // 49 + 199
    expect(result.totals.costUsd).toBe(60);
    expect(result.totals.grossMarginUsd).toBe(188);
    expect(result.totals.grossMarginPercent).toBe(76); // 188/248 ≈ 75.8 → 76
  });

  it('handles large BigInt without losing precision', async () => {
    const svc = new CogsService(
      makePrismaMock({
        founders: [{ id: 'f1', email: 'a@x.com', name: null, plan: 'startup' }],
        projects: [{ id: 'p1', founderId: 'f1' }],
        // 100 USD = 100_000_000 micro-USD — well within safe integer range
        // but the service uses BigInt for safety. Just sanity-check the math.
        chatAggs: [{ founderId: 'f1', _sum: { totalCostMicroUsd: 100_000_000n } }],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows[0].costBreakdownUsd.chat).toBe(100);
    expect(result.rows[0].costUsd).toBe(100);
  });

  it('skips groupBy rows whose project no longer exists', async () => {
    // Drafts can outlive their projects if a project is deleted but
    // drafts (audit rows) are kept. The lookup should silently skip them.
    const svc = new CogsService(
      makePrismaMock({
        founders: [{ id: 'f1', email: 'a@x.com', name: null, plan: 'startup' }],
        projects: [{ id: 'p1', founderId: 'f1' }],
        draftAggs: [
          { projectId: 'p1', _sum: { llmCostMicroUsd: 5_000_000 } },
          { projectId: 'ghost', _sum: { llmCostMicroUsd: 99_000_000 } }, // orphaned
        ],
      }),
    );
    const result = await svc.getCogs('2026-05');
    expect(result.rows[0].costBreakdownUsd.drafts).toBe(5); // ghost discarded
  });
});
