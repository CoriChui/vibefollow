/**
 * stuckOnboardingRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { stuckOnboardingRule } from './stuck-onboarding.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-05T10:00:00.000Z');

function makePrisma(users: Array<{ id: string; traits: Record<string, unknown> }>) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('onboarding_stall');

describe('stuckOnboardingRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns users with lifecycle=onboarding, created >= 48h ago, key_actions_done < 2', async () => {
    const users = [
      { id: 'user-1', traits: { key_actions_done: 0 } },
      { id: 'user-2', traits: { key_actions_done: 1 } },
    ];
    const prisma = makePrisma(users);

    const result = await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(2);
    expect(result.map((r) => r.trackedUserId)).toEqual(['user-1', 'user-2']);
    expect(result.every((r) => r.ruleName === 'onboarding_stall')).toBe(true);
  });

  it('excludes users with key_actions_done >= 2', async () => {
    const users = [
      { id: 'user-completed', traits: { key_actions_done: 2 } },
      { id: 'user-completed-more', traits: { key_actions_done: 5 } },
    ];
    const prisma = makePrisma(users);

    const result = await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('treats missing key_actions_done trait as 0 (eligible)', async () => {
    const users = [{ id: 'user-no-trait', traits: {} }];
    const prisma = makePrisma(users);

    const result = await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
  });

  it('queries prisma with correct cutoff date (48h ago) and lifecycle=onboarding', async () => {
    const prisma = makePrisma([]);

    await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const expectedCutoff = DateTime.fromJSDate(FIXED_NOW).minus({ hours: 48 }).toJSDate();
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { lifecycleStage: string; createdAt: { lte: Date } } }],
    ];
    expect(firstCallArgs[0].where.lifecycleStage).toBe('onboarding');
    expect(firstCallArgs[0].where.createdAt.lte.getTime()).toBeCloseTo(
      expectedCutoff.getTime(),
      -2,
    );
  });
});
