import { computeHourlyBudget } from './compute-budget.js';
import type { PrismaService } from '../../../database/prisma.service.js';

function mockPrisma(row: { total: number; bounced: number; complained: number }): PrismaService {
  return {
    $queryRaw: jest.fn().mockResolvedValue([
      {
        total: BigInt(row.total),
        bounced: BigInt(row.bounced),
        complained: BigInt(row.complained),
      },
    ]),
  } as unknown as PrismaService;
}

const HEALTHY = { total: 100, bounced: 0, complained: 0 };
const VERIFIED_FRESH = new Date('2026-05-27T00:00:00Z');
const VERIFIED_MATURE = new Date('2026-04-01T00:00:00Z'); // ~56 days ago
const NOW = new Date('2026-05-27T12:00:00Z');

describe('computeHourlyBudget', () => {
  it('trial + fresh domain → warmup cap of 4/h (well below the 20 base)', async () => {
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'trial', dkimVerifiedAt: VERIFIED_FRESH },
      NOW,
    );
    expect(result.budget).toBe(4);
    expect(result.warmup).toBe(4);
    expect(result.base).toBe(20);
    expect(result.reasons).toContain('warmup_cap:4');
  });

  it('scale + fresh domain → still 4/h warmup, NOT 500 base', async () => {
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'scale', dkimVerifiedAt: VERIFIED_FRESH },
      NOW,
    );
    expect(result.budget).toBe(4);
    expect(result.reasons).toContain('warmup_cap:4');
  });

  it('startup + mature domain → 50/h plan cap', async () => {
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'startup', dkimVerifiedAt: VERIFIED_MATURE },
      NOW,
    );
    expect(result.budget).toBe(50);
    expect(result.warmup).toBeNull();
    expect(result.base).toBe(50);
    expect(result.reasons).toContain('plan_cap:50');
  });

  it('growing + mature domain → 200/h', async () => {
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'growing', dkimVerifiedAt: VERIFIED_MATURE },
      NOW,
    );
    expect(result.budget).toBe(200);
  });

  it('scale + mature domain → 500/h', async () => {
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'scale', dkimVerifiedAt: VERIFIED_MATURE },
      NOW,
    );
    expect(result.budget).toBe(500);
  });

  it('enterprise + mature domain → 2000/h', async () => {
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'enterprise', dkimVerifiedAt: VERIFIED_MATURE },
      NOW,
    );
    expect(result.budget).toBe(2000);
  });

  it('scale + mature + bounce 6% → halved to 250/h', async () => {
    const result = await computeHourlyBudget(
      mockPrisma({ total: 1000, bounced: 60, complained: 0 }),
      { projectId: 'p-1', plan: 'scale', dkimVerifiedAt: VERIFIED_MATURE },
      NOW,
    );
    expect(result.budget).toBe(250);
    expect(result.multiplier).toBe(0.5);
    expect(result.reasons.some((r) => r.startsWith('bounce_halve'))).toBe(true);
  });

  it('growing + mature + bounce 9% → paused (budget 0)', async () => {
    const result = await computeHourlyBudget(
      mockPrisma({ total: 1000, bounced: 90, complained: 0 }),
      { projectId: 'p-1', plan: 'growing', dkimVerifiedAt: VERIFIED_MATURE },
      NOW,
    );
    expect(result.budget).toBe(0);
    expect(result.multiplier).toBe(0);
    expect(result.reasons.some((r) => r.startsWith('bounce_pause'))).toBe(true);
  });

  it('day-10 mid-warmup + scale plan → 125 warmup wins over 500 plan', async () => {
    const day10 = new Date(VERIFIED_FRESH.getTime() + 10 * 86_400_000);
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'scale', dkimVerifiedAt: VERIFIED_FRESH },
      day10,
    );
    expect(result.budget).toBe(125);
    expect(result.warmup).toBe(125);
  });

  it('day-22 (warmup ended) + startup → 50 plan cap, warmup=null', async () => {
    const day22 = new Date(VERIFIED_FRESH.getTime() + 22 * 86_400_000);
    const result = await computeHourlyBudget(
      mockPrisma(HEALTHY),
      { projectId: 'p-1', plan: 'startup', dkimVerifiedAt: VERIFIED_FRESH },
      day22,
    );
    expect(result.budget).toBe(50);
    expect(result.warmup).toBeNull();
  });

  it('reasons are diagnostic and ordered (warmup, then plan, then health)', async () => {
    const result = await computeHourlyBudget(
      mockPrisma({ total: 1000, bounced: 60, complained: 0 }),
      { projectId: 'p-1', plan: 'scale', dkimVerifiedAt: VERIFIED_FRESH },
      NOW,
    );
    // Scale + day-0 → warmup wins (4); bounce 6% → halve (multiplier 0.5)
    expect(result.budget).toBe(2);
    expect(result.reasons[0]).toBe('warmup_cap:4');
    expect(result.reasons.some((r) => r.startsWith('bounce_halve'))).toBe(true);
  });
});
