/**
 * dry-run-count.spec.ts
 *
 * Unit tests for DryRunCountService.
 * Prisma is mocked; no database required.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DryRunCountService } from './dry-run-count.service.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRows(count: number): Array<{ id: string }> {
  return Array.from({ length: count }, (_, i) => ({ id: `user-${i}` }));
}

function makePrisma(resolveWithRows: Array<{ id: string }> | number) {
  return {
    trackedUser: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          typeof resolveWithRows === 'number' ? makeRows(resolveWithRows) : resolveWithRows,
        ),
    },
  };
}

function makeSlowPrisma(delayMs: number) {
  return {
    trackedUser: {
      findMany: jest
        .fn()
        .mockImplementation(
          () =>
            new Promise<Array<{ id: string }>>((resolve) =>
              setTimeout(() => resolve(makeRows(10)), delayMs),
            ),
        ),
    },
  };
}

// Valid DSL predicate (has at least one indexed field).
const VALID_DSL = { lifecycleStage: { in: ['trial'] } };

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('DryRunCountService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ advanceTimers: false });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns exact count when ≤ 1000 matches', async () => {
    const prisma = makePrisma(42);
    const service = new DryRunCountService(prisma as never);

    const promise = service.dryRunCount('project-1', VALID_DSL);
    // Let the resolved promise propagate before advancing timers.
    void jest.runAllTimersAsync();

    const result = await promise;
    expect(result.audienceSize).toBe(42);
    expect(result.more).toBe(false);
    expect(result.took_ms).toBeGreaterThanOrEqual(0);
  });

  it('returns audienceSize=1000, more=true when findMany returns 1001 rows', async () => {
    const prisma = makePrisma(1001);
    const service = new DryRunCountService(prisma as never);

    const promise = service.dryRunCount('project-1', VALID_DSL);
    void jest.runAllTimersAsync();

    const result = await promise;
    expect(result.audienceSize).toBe(1000);
    expect(result.more).toBe(true);
  });

  it('boundary: exactly 1000 rows → audienceSize=1000, more=false', async () => {
    const prisma = makePrisma(1000);
    const service = new DryRunCountService(prisma as never);

    const promise = service.dryRunCount('project-1', VALID_DSL);
    void jest.runAllTimersAsync();

    const result = await promise;
    expect(result.audienceSize).toBe(1000);
    expect(result.more).toBe(false);
  });

  it('returns audienceSize=-1, more=true, took_ms=500 when query exceeds 500ms', async () => {
    // Use real timers so setTimeout in the service fires accurately.
    jest.useRealTimers();

    const prisma = makeSlowPrisma(600); // Simulates a 600ms query
    const service = new DryRunCountService(prisma as never);

    const result = await service.dryRunCount('project-1', VALID_DSL);
    expect(result.audienceSize).toBe(-1);
    expect(result.more).toBe(true);
    expect(result.took_ms).toBe(500);
  }, 2000); // generous timeout for the real timer test

  it('throws NeedsIndexWarning for traits-only predicate', async () => {
    const prisma = makePrisma(0);
    const service = new DryRunCountService(prisma as never);

    await expect(
      service.dryRunCount('project-1', { traits: { plan: { eq: 'pro' } } }),
    ).rejects.toThrow('needs_index_warning');

    expect(prisma.trackedUser.findMany).not.toHaveBeenCalled();
  });

  it('throws ZodError for an unknown field', async () => {
    const prisma = makePrisma(0);
    const service = new DryRunCountService(prisma as never);

    await expect(
      service.dryRunCount('project-1', { unknownField: { eq: 'foo' } }),
    ).rejects.toThrow();

    expect(prisma.trackedUser.findMany).not.toHaveBeenCalled();
  });

  it('injects projectId into the Prisma where clause', async () => {
    const prisma = makePrisma(5);
    const service = new DryRunCountService(prisma as never);

    const promise = service.dryRunCount('project-abc', VALID_DSL);
    void jest.runAllTimersAsync();
    await promise;

    const findManyMock = prisma.trackedUser.findMany;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const callArg = findManyMock.mock.calls[0]![0] as {
      where: { projectId: string };
      take: number;
    };
    expect(callArg.where.projectId).toBe('project-abc');
    expect(callArg.take).toBe(1001);
  });

  it('zero matches → audienceSize=0, more=false', async () => {
    const prisma = makePrisma(0);
    const service = new DryRunCountService(prisma as never);

    const promise = service.dryRunCount('project-1', VALID_DSL);
    void jest.runAllTimersAsync();

    const result = await promise;
    expect(result.audienceSize).toBe(0);
    expect(result.more).toBe(false);
  });
});
