/**
 * customSegmentMatcher unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { customSegmentMatcher } from './custom-segment.rule.js';
import { NeedsIndexWarning } from '../../../trigger-rules/dsl/compile-predicate.js';

// ---------------------------------------------------------------------------
// Prisma mock helpers
// ---------------------------------------------------------------------------

function makePrisma(users: Array<{ id: string }>) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('customSegmentMatcher', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns matches for an indexed lifecycleStage predicate', async () => {
    // 5-user fixture: 3 users returned by mock (matching past_due + yearly).
    const prisma = makePrisma([{ id: 'user-1' }, { id: 'user-2' }, { id: 'user-3' }]);

    const result = await customSegmentMatcher({
      projectId: 'proj-1',
      predicate: {
        lifecycleStage: { eq: 'past_due' },
        planInterval: { eq: 'yearly' },
      } as never,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ trackedUserId: 'user-1', ruleName: 'custom_segment' });
    expect(result[1]).toEqual({ trackedUserId: 'user-2', ruleName: 'custom_segment' });
    expect(result[2]).toEqual({ trackedUserId: 'user-3', ruleName: 'custom_segment' });
  });

  it('passes projectId and compiled WHERE clause to findMany', async () => {
    const prisma = makePrisma([{ id: 'user-1' }]);

    await customSegmentMatcher({
      projectId: 'proj-abc',
      predicate: {
        lifecycleStage: { eq: 'trial' },
      } as never,
      prisma: prisma as never,
    });

    const [callArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { projectId: string; AND: unknown[] }; take: number }],
    ];
    expect(callArgs[0].where.projectId).toBe('proj-abc');
    // Compiler always injects manuallyDisabled + negativelyRepliedAt guards in AND.
    expect(Array.isArray(callArgs[0].where.AND)).toBe(true);
    expect(callArgs[0].where.AND.length).toBeGreaterThanOrEqual(2);
    // Hard cap must be respected.
    expect(callArgs[0].take).toBe(1000);
  });

  it('returns empty array when no users match', async () => {
    const prisma = makePrisma([]);

    const result = await customSegmentMatcher({
      projectId: 'proj-1',
      predicate: { planInterval: { in: ['yearly'] } } as never,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('throws NeedsIndexWarning for a traits-only (un-indexed) predicate', async () => {
    const prisma = makePrisma([]);

    await expect(
      customSegmentMatcher({
        projectId: 'proj-1',
        predicate: { traits: { foo: { eq: 'bar' } } } as never,
        prisma: prisma as never,
      }),
    ).rejects.toThrow(NeedsIndexWarning);

    // findMany should never be called when compilation fails.
    expect(prisma.trackedUser.findMany).not.toHaveBeenCalled();
  });

  it('throws NeedsIndexWarning message contains needs_index_warning', async () => {
    const prisma = makePrisma([]);

    await expect(
      customSegmentMatcher({
        projectId: 'proj-1',
        predicate: { traits: { plan: { eq: 'gold' } } } as never,
        prisma: prisma as never,
      }),
    ).rejects.toThrow(/needs_index_warning/);
  });
});
