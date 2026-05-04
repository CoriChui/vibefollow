/**
 * activationNudgeRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { activationNudgeRule } from './activation-nudge.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-05T10:00:00.000Z');

function makePrisma(
  users: Array<{ id: string; traits: Record<string, unknown> }>,
  totalKeyActions = 3,
) {
  return {
    keyAction: {
      count: jest.fn().mockResolvedValue(totalKeyActions),
    },
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('activation_nudge');

describe('activationNudgeRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns users who completed ≥1 but < total key actions, inactive for 3+ days', async () => {
    const users = [
      { id: 'user-partial', traits: { key_actions_done: 1 } },
      { id: 'user-partial-2', traits: { key_actions_done: 2 } },
    ];
    const prisma = makePrisma(users, 3);

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(2);
    expect(result.every((r) => r.ruleName === 'activation_nudge')).toBe(true);
  });

  it('excludes users with key_actions_done = 0 (not started yet)', async () => {
    const prisma = makePrisma([{ id: 'user-not-started', traits: { key_actions_done: 0 } }], 3);

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users who completed all key actions', async () => {
    const prisma = makePrisma([{ id: 'user-done', traits: { key_actions_done: 3 } }], 3);

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('returns empty array when project has no key actions configured', async () => {
    const prisma = makePrisma([{ id: 'user-1', traits: { key_actions_done: 1 } }], 0);

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('queries prisma with lifecycle=onboarding and 3-day inactivity cutoff', async () => {
    const prisma = makePrisma([], 3);

    await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { lifecycleStage: string; lastEventAt: unknown } }],
    ];
    expect(firstCallArgs[0].where.lifecycleStage).toBe('onboarding');
    expect(firstCallArgs[0].where.lastEventAt).toBeDefined();
  });
});
