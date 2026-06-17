/**
 * reEngagementRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { reEngagementRule } from './re-engagement.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

function makePrisma(
  users: Array<{ id: string; stageEnteredAt: Date }>,
  winbackDrafts: Array<{ trackedUserId: string; createdAt: Date }> = [],
) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
    draft: {
      findMany: jest.fn().mockResolvedValue(winbackDrafts),
    },
  };
}

const defaultPredicate = defaultPredicateFor('at_risk_winback');

describe('reEngagementRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns at_risk users who have been at_risk for 3+ days', async () => {
    const prisma = makePrisma([
      { id: 'user-at-risk', stageEnteredAt: new Date('2024-06-01T00:00:00.000Z') },
    ]);

    const result = await reEngagementRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ trackedUserId: 'user-at-risk', ruleName: 'at_risk_winback' });
  });

  it('returns empty array when no matching users', async () => {
    const prisma = makePrisma([]);

    const result = await reEngagementRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('queries with lifecycle=at_risk and stageEnteredAt <= 3 days ago', async () => {
    const prisma = makePrisma([]);

    await reEngagementRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const expectedCutoff = DateTime.fromJSDate(FIXED_NOW).minus({ days: 3 }).toJSDate();
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [
        {
          where: {
            lifecycleStage: string;
            stageEnteredAt: { lte: Date };
            manuallyDisabled: boolean;
          };
        },
      ],
    ];
    expect(firstCallArgs[0].where.lifecycleStage).toBe('at_risk');
    expect(firstCallArgs[0].where.stageEnteredAt.lte.getTime()).toBeCloseTo(
      expectedCutoff.getTime(),
      -2,
    );
  });

  it('excludes manuallyDisabled users via prisma where clause', async () => {
    const prisma = makePrisma([]);

    await reEngagementRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { manuallyDisabled: boolean } }],
    ];
    expect(firstCallArgs[0].where.manuallyDisabled).toBe(false);
  });

  it('excludes a user who already has 3 at_risk_winback drafts this spell', async () => {
    const stageEnteredAt = new Date('2024-06-01T00:00:00.000Z');
    const prisma = makePrisma(
      [{ id: 'u1', stageEnteredAt }],
      [
        { trackedUserId: 'u1', createdAt: new Date('2024-06-02T00:00:00.000Z') },
        { trackedUserId: 'u1', createdAt: new Date('2024-06-04T00:00:00.000Z') },
        { trackedUserId: 'u1', createdAt: new Date('2024-06-06T00:00:00.000Z') },
      ],
    );
    const result = await reEngagementRule({
      projectId: 'p1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });
    expect(result).toEqual([]);
  });

  it('includes a user with only 2 winback drafts this spell', async () => {
    const stageEnteredAt = new Date('2024-06-01T00:00:00.000Z');
    const prisma = makePrisma(
      [{ id: 'u1', stageEnteredAt }],
      [
        { trackedUserId: 'u1', createdAt: new Date('2024-06-02T00:00:00.000Z') },
        { trackedUserId: 'u1', createdAt: new Date('2024-06-04T00:00:00.000Z') },
      ],
    );
    const result = await reEngagementRule({
      projectId: 'p1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });
    expect(result).toEqual([{ trackedUserId: 'u1', ruleName: 'at_risk_winback' }]);
  });

  it('ignores winback drafts created before the current stageEnteredAt (spell-scoped)', async () => {
    const stageEnteredAt = new Date('2024-06-05T00:00:00.000Z');
    const prisma = makePrisma(
      [{ id: 'u1', stageEnteredAt }],
      [
        // 3 drafts but all before this spell's stageEnteredAt → don't count
        { trackedUserId: 'u1', createdAt: new Date('2024-05-01T00:00:00.000Z') },
        { trackedUserId: 'u1', createdAt: new Date('2024-05-03T00:00:00.000Z') },
        { trackedUserId: 'u1', createdAt: new Date('2024-05-05T00:00:00.000Z') },
      ],
    );
    const result = await reEngagementRule({
      projectId: 'p1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });
    expect(result).toEqual([{ trackedUserId: 'u1', ruleName: 'at_risk_winback' }]);
  });
});
