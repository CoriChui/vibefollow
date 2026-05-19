/**
 * stuckOnboardingRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Specs drive the matcher via the canonical Event + KeyAction tables —
 * the same projection the lifecycle service uses for stage transitions.
 * No `traits.key_actions_done` stand-in is involved.
 */

import { DateTime } from 'luxon';
import { stuckOnboardingRule } from './stuck-onboarding.rule.js';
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

const defaultPredicate = defaultPredicateFor('onboarding_stall');

describe('stuckOnboardingRule', () => {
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

  it('returns users with <2 KeyActions done (event-derived) and stale signup', async () => {
    const prisma = makePrisma(
      threeKeyActions,
      [{ id: 'user-zero' }, { id: 'user-one' }],
      [{ trackedUserId: 'user-one', name: 'workspace_created', _count: { _all: 1 } }],
    );

    const result = await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(2);
    expect(result.map((r) => r.trackedUserId).sort()).toEqual(['user-one', 'user-zero']);
    expect(result.every((r) => r.ruleName === 'onboarding_stall')).toBe(true);
  });

  it('excludes users with ≥2 KeyActions satisfied', async () => {
    const prisma = makePrisma(
      threeKeyActions,
      [{ id: 'user-two' }, { id: 'user-three' }],
      [
        { trackedUserId: 'user-two', name: 'workspace_created', _count: { _all: 1 } },
        { trackedUserId: 'user-two', name: 'user_invited', _count: { _all: 1 } },
        { trackedUserId: 'user-three', name: 'workspace_created', _count: { _all: 1 } },
        { trackedUserId: 'user-three', name: 'user_invited', _count: { _all: 1 } },
        { trackedUserId: 'user-three', name: 'export_completed', _count: { _all: 1 } },
      ],
    );

    const result = await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('treats no events as 0 KeyActions done (eligible)', async () => {
    const prisma = makePrisma(threeKeyActions, [{ id: 'user-cold' }], []);

    const result = await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
  });

  it('matches all stuck users when project has no KeyActions configured', async () => {
    // Projects without KeyActions can't compute "partial completion" — every
    // user reads as 0 done, which always satisfies `< maxKeyActions=2`. The
    // intent is preserved: stuck users in projects that haven't configured
    // KeyActions yet are still eligible to be nudged.
    const prisma = makePrisma([], [{ id: 'user-1' }, { id: 'user-2' }], []);

    const result = await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(2);
  });

  it('queries prisma with user_signed_up-event cutoff (48h ago) and lifecycle=onboarding', async () => {
    const prisma = makePrisma(threeKeyActions, [], []);

    await stuckOnboardingRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const expectedCutoff = DateTime.fromJSDate(FIXED_NOW).minus({ hours: 48 }).toJSDate();
    type Where = {
      lifecycleStage: string;
      events: { some: { name: string; occurredAt: { lte: Date } } };
    };
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [[{ where: Where }]];
    expect(firstCallArgs[0].where.lifecycleStage).toBe('onboarding');
    expect(firstCallArgs[0].where.events.some.name).toBe('user_signed_up');
    expect(firstCallArgs[0].where.events.some.occurredAt.lte.getTime()).toBeCloseTo(
      expectedCutoff.getTime(),
      -2,
    );
  });
});
