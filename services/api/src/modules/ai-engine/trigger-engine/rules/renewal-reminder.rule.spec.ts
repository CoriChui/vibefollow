/**
 * renewalReminderRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Specs drive the matcher with the denormalized plan state ingest writes
 * on every `subscription_changed` event — `planInterval` and `planChangedAt`
 * on `TrackedUser`. The matcher derives the next renewal moment from those
 * fields; no `properties.renewal_at` is involved.
 */

import { DateTime } from 'luxon';
import { renewalReminderRule } from './renewal-reminder.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2026-05-05T10:00:00.000Z');

interface FakeUser {
  id: string;
  planInterval: 'monthly' | 'yearly' | 'lifetime' | null;
  planChangedAt: Date | null;
}

function makePrisma(users: FakeUser[]) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('renewal_reminder');

describe('renewalReminderRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns monthly subscribers whose next renewal lands inside daysBefore window', async () => {
    // Monthly plan, last changed 25 days ago → next renewal 5 days from now ✓ (within 7-day window)
    const changedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 25 }).toJSDate();
    const prisma = makePrisma([
      { id: 'user-monthly-renews-in-5d', planInterval: 'monthly', planChangedAt: changedAt },
    ]);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      trackedUserId: 'user-monthly-renews-in-5d',
      ruleName: 'renewal_reminder',
    });
  });

  it('rolls renewal forward across multiple cycles for long-running subscribers', async () => {
    // Monthly plan unchanged for ~6 months: derived renewal should be 6 cycles
    // ahead, still landing inside the 7-day window.
    const changedAt = DateTime.fromJSDate(FIXED_NOW)
      .minus({ months: 6, days: -3 }) // ~6 months and 3 days BEFORE now: next cycle is 3 days out
      .toJSDate();
    const prisma = makePrisma([
      { id: 'user-long-running', planInterval: 'monthly', planChangedAt: changedAt },
    ]);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
  });

  it('excludes users whose renewal is further out than the window', async () => {
    // Monthly plan, last changed 10 days ago → next renewal ~20 days out ✗
    const changedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 10 }).toJSDate();
    const prisma = makePrisma([
      { id: 'user-far', planInterval: 'monthly', planChangedAt: changedAt },
    ]);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('handles missing planInterval or planChangedAt gracefully', async () => {
    const prisma = makePrisma([
      { id: 'user-no-interval', planInterval: null, planChangedAt: FIXED_NOW },
      { id: 'user-no-changed-at', planInterval: 'monthly', planChangedAt: null },
    ]);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('queries Prisma with the right cooldown + plan-interval filter', async () => {
    const prisma = makePrisma([]);

    await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    type Where = {
      lifecycleStage: { in: string[] };
      planInterval: { in: string[] };
      planChangedAt: { not: null };
      drafts: { none: { triggerRule: string; createdAt: { gte: Date } } };
    };
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [[{ where: Where }]];
    expect(firstCallArgs[0].where.lifecycleStage).toEqual({ in: ['activated', 'converted'] });
    // Lifetime subscribers have no recurring renewal and are excluded.
    expect(firstCallArgs[0].where.planInterval).toEqual({ in: ['monthly', 'yearly'] });
    expect(firstCallArgs[0].where.drafts.none.triggerRule).toBe('renewal_reminder');
    const expectedCooldown = DateTime.fromJSDate(FIXED_NOW)
      .minus({ days: defaultPredicate.cooldownDays })
      .toJSDate();
    expect(firstCallArgs[0].where.drafts.none.createdAt.gte.getTime()).toBeCloseTo(
      expectedCooldown.getTime(),
      -2,
    );
  });
});
