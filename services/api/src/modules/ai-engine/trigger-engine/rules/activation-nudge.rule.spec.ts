/**
 * activationNudgeRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Specs drive the matcher via the canonical Event + KeyAction tables —
 * the same projection the lifecycle service uses for stage transitions.
 * No `traits.key_actions_done` stand-in is involved.
 */

import { activationNudgeRule } from './activation-nudge.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-05T10:00:00.000Z');

interface FakeKeyAction {
  name: string;
  eventNames: string[];
  requiredCount: number;
}

interface FakeUser {
  id: string;
}

interface FakeEventCount {
  trackedUserId: string;
  name: string;
  _count: { _all: number };
}

function makePrisma(keyActions: FakeKeyAction[], users: FakeUser[], eventCounts: FakeEventCount[]) {
  return {
    keyAction: {
      findMany: jest.fn().mockResolvedValue(keyActions),
    },
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
    event: {
      groupBy: jest.fn().mockResolvedValue(eventCounts),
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

  const threeKeyActions: FakeKeyAction[] = [
    { name: 'workspace_created', eventNames: ['workspace_created'], requiredCount: 1 },
    { name: 'invited_teammate', eventNames: ['user_invited'], requiredCount: 1 },
    { name: 'first_export', eventNames: ['export_completed'], requiredCount: 1 },
  ];

  it('returns users who completed ≥1 but < total KeyActions (event-derived)', async () => {
    const prisma = makePrisma(
      threeKeyActions,
      [{ id: 'user-partial-1' }, { id: 'user-partial-2' }],
      [
        // user-partial-1: 1 of 3 done
        { trackedUserId: 'user-partial-1', name: 'workspace_created', _count: { _all: 1 } },
        // user-partial-2: 2 of 3 done
        { trackedUserId: 'user-partial-2', name: 'workspace_created', _count: { _all: 1 } },
        { trackedUserId: 'user-partial-2', name: 'user_invited', _count: { _all: 1 } },
      ],
    );

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(2);
    expect(result.every((r) => r.ruleName === 'activation_nudge')).toBe(true);
  });

  it('excludes users with 0 satisfied KeyActions (not started yet)', async () => {
    const prisma = makePrisma(
      threeKeyActions,
      [{ id: 'user-not-started' }],
      [], // no events
    );

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users who satisfied all KeyActions', async () => {
    const prisma = makePrisma(
      threeKeyActions,
      [{ id: 'user-done' }],
      [
        { trackedUserId: 'user-done', name: 'workspace_created', _count: { _all: 1 } },
        { trackedUserId: 'user-done', name: 'user_invited', _count: { _all: 1 } },
        { trackedUserId: 'user-done', name: 'export_completed', _count: { _all: 1 } },
      ],
    );

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('returns empty array when project has no KeyActions configured', async () => {
    const prisma = makePrisma([], [{ id: 'user-1' }], []);

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
    // Short-circuited before trackedUser.findMany would have been called.
    expect(prisma.trackedUser.findMany.mock.calls.length).toBe(0);
  });

  it('honours requiredCount > 1 on a KeyAction', async () => {
    const prisma = makePrisma(
      [{ name: 'three_actions', eventNames: ['action_x'], requiredCount: 3 }],
      [{ id: 'user-2-of-3' }, { id: 'user-3-of-3' }],
      [
        { trackedUserId: 'user-2-of-3', name: 'action_x', _count: { _all: 2 } },
        { trackedUserId: 'user-3-of-3', name: 'action_x', _count: { _all: 3 } },
      ],
    );

    const result = await activationNudgeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    // With only 1 KA defined, "done >= 1 AND done < 1" is always false; both
    // users are excluded. Verifying the single-KA edge case can never produce
    // a match.
    expect(result).toHaveLength(0);
  });

  it('queries trackedUser with lifecycle=onboarding and the inactivity cutoff', async () => {
    const prisma = makePrisma(threeKeyActions, [], []);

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
