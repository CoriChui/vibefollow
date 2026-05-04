/**
 * trialUrgencyRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { trialUrgencyRule } from './trial-urgency.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

function makePrisma(users: Array<{ id: string; traits: Record<string, unknown> }>) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('trial_expiring');

describe('trialUrgencyRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns users whose trial ends within 48h', async () => {
    // Trial ends in 24h ✓
    const trialEndsAt = DateTime.fromJSDate(FIXED_NOW).plus({ hours: 24 }).toISO();
    const prisma = makePrisma([{ id: 'user-expiring', traits: { trial_ends_at: trialEndsAt } }]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ trackedUserId: 'user-expiring', ruleName: 'trial_expiring' });
  });

  it('excludes users whose trial has already expired', async () => {
    // Trial ended 1h ago ✗
    const trialEndsAt = DateTime.fromJSDate(FIXED_NOW).minus({ hours: 1 }).toISO();
    const prisma = makePrisma([{ id: 'user-expired', traits: { trial_ends_at: trialEndsAt } }]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users whose trial ends after the 48h window', async () => {
    // Trial ends in 72h ✗
    const trialEndsAt = DateTime.fromJSDate(FIXED_NOW).plus({ hours: 72 }).toISO();
    const prisma = makePrisma([{ id: 'user-far', traits: { trial_ends_at: trialEndsAt } }]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users with missing or invalid trial_ends_at', async () => {
    const prisma = makePrisma([
      { id: 'user-no-date', traits: {} },
      { id: 'user-bad-date', traits: { trial_ends_at: 42 } },
    ]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes terminal/post-trial stages via prisma where clause', async () => {
    const prisma = makePrisma([]);

    await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { lifecycleStage: unknown } }],
    ];
    // Trial nudge no longer makes sense for users who are already paying
    // (converted), have departed (cancelled), or are terminal (churned/unsubscribed).
    expect(firstCallArgs[0].where.lifecycleStage).toEqual({
      notIn: ['converted', 'cancelled', 'churned', 'unsubscribed'],
    });
  });
});
