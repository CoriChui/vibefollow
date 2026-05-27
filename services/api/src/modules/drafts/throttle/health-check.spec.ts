import {
  fetchProjectHealth,
  SAMPLE_SIZE_FLOOR,
  BOUNCE_HALVE_THRESHOLD,
  BOUNCE_PAUSE_THRESHOLD,
  COMPLAINT_HALVE_THRESHOLD,
  COMPLAINT_PAUSE_THRESHOLD,
} from './health-check.js';
import type { PrismaService } from '../../../database/prisma.service.js';

/**
 * fetchProjectHealth runs one $queryRaw aggregate. We stub it with a
 * matching shape and assert the multiplier/reasons logic — the SQL is
 * trivial and would be covered by an integration test elsewhere.
 */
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

describe('fetchProjectHealth', () => {
  it('returns multiplier 1.0 when there are zero recent sends', async () => {
    const prisma = mockPrisma({ total: 0, bounced: 0, complained: 0 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result).toEqual({
      recentSends: 0,
      bounceRate: 0,
      complaintRate: 0,
      multiplier: 1,
      reasons: [],
    });
  });

  it('returns multiplier 1.0 below the sample-size floor regardless of rates', async () => {
    // 4 bounces in 10 sends = 40% — would normally pause, but n<50 is noise.
    const prisma = mockPrisma({ total: SAMPLE_SIZE_FLOOR - 1, bounced: 20, complained: 0 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.multiplier).toBe(1);
    expect(result.reasons).toEqual([]);
  });

  it('returns multiplier 1.0 exactly at the bounce-halve threshold (5.0%)', async () => {
    const prisma = mockPrisma({ total: 100, bounced: 5, complained: 0 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.bounceRate).toBe(BOUNCE_HALVE_THRESHOLD);
    expect(result.multiplier).toBe(1); // > threshold, not >=
  });

  it('returns multiplier 0.5 just above the bounce-halve threshold (5.1%)', async () => {
    const prisma = mockPrisma({ total: 1000, bounced: 51, complained: 0 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.bounceRate).toBeCloseTo(0.051, 5);
    expect(result.multiplier).toBe(0.5);
    expect(result.reasons).toContain('bounce_halve:5.10%');
  });

  it('returns multiplier 0.5 just below the bounce-pause threshold (7.9%)', async () => {
    const prisma = mockPrisma({ total: 1000, bounced: 79, complained: 0 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.multiplier).toBe(0.5);
  });

  it('returns multiplier 0 just above the bounce-pause threshold (8.1%)', async () => {
    const prisma = mockPrisma({ total: 1000, bounced: 81, complained: 0 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.bounceRate).toBeCloseTo(0.081, 5);
    expect(result.multiplier).toBe(0);
    expect(result.reasons[0]).toMatch(/^bounce_pause:/);
  });

  it('returns multiplier 0.5 just above complaint-halve threshold (0.06%)', async () => {
    // 6 complaints in 10000 sends = 0.06%
    const prisma = mockPrisma({ total: 10_000, bounced: 0, complained: 6 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.complaintRate).toBeCloseTo(0.0006, 6);
    expect(result.multiplier).toBe(0.5);
    expect(result.reasons[0]).toMatch(/^complaint_halve:/);
  });

  it('returns multiplier 0 above complaint-pause threshold (0.09%)', async () => {
    // 9 complaints in 10000 = 0.09%, above the 0.08% pause threshold
    const prisma = mockPrisma({ total: 10_000, bounced: 0, complained: 9 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.complaintRate).toBeCloseTo(0.0009, 6);
    expect(result.multiplier).toBe(0);
    expect(result.reasons[0]).toMatch(/^complaint_pause:/);
  });

  it('stays at 0.5 at complaint=0.08% exactly (pause threshold, strict >)', async () => {
    // 8 complaints in 10000 = 0.08% exactly. With strict-> semantics, doesn't pause.
    const prisma = mockPrisma({ total: 10_000, bounced: 0, complained: 8 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.complaintRate).toBe(0.0008);
    expect(result.multiplier).toBe(0.5);
    expect(result.reasons[0]).toMatch(/^complaint_halve:/);
  });

  it('stays at 1.0 exactly at the complaint-halve threshold (0.05%)', async () => {
    // 5 complaints in 10000 sends = 0.05%
    const prisma = mockPrisma({ total: 10_000, bounced: 0, complained: 5 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.complaintRate).toBe(COMPLAINT_HALVE_THRESHOLD);
    expect(result.multiplier).toBe(1);
  });

  it('worst-of bounce+complaint wins (bounce halves, complaint pauses → pause)', async () => {
    // bounce 6%, complaint 0.09% → bounce halves but complaint pauses → pause
    const prisma = mockPrisma({ total: 10_000, bounced: 600, complained: 9 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.multiplier).toBe(0);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^bounce_halve:/),
        expect.stringMatching(/^complaint_pause:/),
      ]),
    );
  });

  it('records BOTH reasons when bounce halves AND complaint halves (diagnostic completeness)', async () => {
    // bounce 5.1%, complaint 0.06% — both halve. Multiplier stays at
    // 0.5 (not 0.25), but reasons array contains both signals so the
    // founder log shows the full picture.
    const prisma = mockPrisma({ total: 10_000, bounced: 510, complained: 6 });
    const result = await fetchProjectHealth(prisma, 'p-1');
    expect(result.multiplier).toBe(0.5);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^bounce_halve:/),
        expect.stringMatching(/^complaint_halve:/),
      ]),
    );
  });

  it('threshold constants are exposed and match spec', () => {
    expect(BOUNCE_HALVE_THRESHOLD).toBe(0.05);
    expect(BOUNCE_PAUSE_THRESHOLD).toBe(0.08);
    expect(COMPLAINT_HALVE_THRESHOLD).toBe(0.0005);
    expect(COMPLAINT_PAUSE_THRESHOLD).toBe(0.0008);
  });
});
