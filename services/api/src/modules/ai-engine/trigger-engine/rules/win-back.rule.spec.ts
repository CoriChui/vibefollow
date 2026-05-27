/**
 * winBackRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { winBackRule } from './win-back.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

function makePrisma(users: Array<{ id: string }>) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('churned_reactivation');

describe('winBackRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns churned users who have been churned for 7+ days', async () => {
    const prisma = makePrisma([{ id: 'user-churned' }]);

    const result = await winBackRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ trackedUserId: 'user-churned', ruleName: 'churned_reactivation' });
  });

  it('returns empty array when no matching users', async () => {
    const prisma = makePrisma([]);

    const result = await winBackRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('queries with lifecycle=churned and stageEnteredAt <= 7 days ago', async () => {
    const prisma = makePrisma([]);

    await winBackRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const expectedCutoff = DateTime.fromJSDate(FIXED_NOW).minus({ days: 7 }).toJSDate();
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
    expect(firstCallArgs[0].where.lifecycleStage).toBe('churned');
    expect(firstCallArgs[0].where.stageEnteredAt.lte.getTime()).toBeCloseTo(
      expectedCutoff.getTime(),
      -2,
    );
  });

  it('excludes manuallyDisabled users via prisma where clause', async () => {
    const prisma = makePrisma([]);

    await winBackRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { manuallyDisabled: boolean } }],
    ];
    expect(firstCallArgs[0].where.manuallyDisabled).toBe(false);
  });
});
