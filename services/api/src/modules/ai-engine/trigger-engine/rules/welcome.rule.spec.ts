/**
 * welcomeRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { welcomeRule } from './welcome.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-05T10:00:00.000Z');

function makePrisma(users: Array<{ id: string }>) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('welcome');

describe('welcomeRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns matching users with signed_up stage and no welcome draft', async () => {
    const prisma = makePrisma([{ id: 'user-1' }, { id: 'user-2' }]);

    const result = await welcomeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    // Inspect the where clause directly to avoid unsafe 'any' assignments from jest matchers.
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [
        {
          where: {
            projectId: string;
            lifecycleStage: { in: string[] };
            events: { some: { name: string; occurredAt: { gte: Date } } };
            drafts: { none: { triggerRule: string; createdAt: { gte: Date } } };
          };
        },
      ],
    ];
    expect(firstCallArgs[0].where.projectId).toBe('project-1');
    // Welcome targets all non-terminal active stages — the lifecycle service
    // flips `signed_up → onboarding` on first event, so a stage filter of
    // ['signed_up', 'trial'] alone would catch only the microsecond window
    // before any event lands. The temporal bound is `withinHours`.
    expect(firstCallArgs[0].where.lifecycleStage).toEqual({
      in: ['signed_up', 'onboarding', 'trial', 'activated'],
    });
    // The withinHours predicate (default 24) is applied as a temporal lower
    // bound on the user_signed_up event — the matcher is event-based, not row-insert-based.
    const expectedCutoff = DateTime.fromJSDate(FIXED_NOW).minus({ hours: 24 }).toJSDate();
    expect(firstCallArgs[0].where.events.some.name).toBe('user_signed_up');
    expect(firstCallArgs[0].where.events.some.occurredAt.gte.getTime()).toBeCloseTo(
      expectedCutoff.getTime(),
      -2,
    );
    // Re-welcome absolute cooldown (default 30 days). Decoupled from
    // `withinHours` so a founder lowering the matching window can't
    // briefly re-eligibilise an already-welcomed user. Re-signup
    // flows after the cooldown DO get welcomed again.
    expect(firstCallArgs[0].where.drafts.none.triggerRule).toBe('welcome');
    const expectedCooldown = DateTime.fromJSDate(FIXED_NOW).minus({ days: 30 }).toJSDate();
    expect(firstCallArgs[0].where.drafts.none.createdAt.gte.getTime()).toBeCloseTo(
      expectedCooldown.getTime(),
      -2,
    );

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ trackedUserId: 'user-1', ruleName: 'welcome' });
    expect(result[1]).toEqual({ trackedUserId: 'user-2', ruleName: 'welcome' });
  });

  it('returns empty array when no matching users exist', async () => {
    const prisma = makePrisma([]);

    const result = await welcomeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes manuallyDisabled users via prisma where clause', async () => {
    const prisma = makePrisma([{ id: 'user-1' }]);

    await welcomeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { manuallyDisabled: boolean } }],
    ];
    expect(firstCallArgs[0].where.manuallyDisabled).toBe(false);
  });

  // Welcome is the ONLY rule that honours welcomeSuppressed — CSV-imported
  // contacts (fire_welcome_emails=false) get every other lifecycle email but
  // never a welcome.
  it('excludes welcomeSuppressed users via prisma where clause', async () => {
    const prisma = makePrisma([{ id: 'user-1' }]);

    await welcomeRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { welcomeSuppressed: boolean } }],
    ];
    expect(firstCallArgs[0].where.welcomeSuppressed).toBe(false);
  });
});
