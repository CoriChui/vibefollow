/**
 * renewalReminderRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { renewalReminderRule } from './renewal-reminder.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2026-05-05T10:00:00.000Z');

interface FakeUser {
  id: string;
  events: Array<{ properties: Record<string, unknown> }>;
}

function makePrisma(users: FakeUser[]) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('renewal_reminder');

function isoOffsetDays(deltaDays: number): string {
  return DateTime.fromJSDate(FIXED_NOW).plus({ days: deltaDays }).toUTC().toISO()!;
}

describe('renewalReminderRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns users whose renewal_at is within the daysBefore window', async () => {
    const users: FakeUser[] = [
      { id: 'user-renews-tomorrow', events: [{ properties: { renewal_at: isoOffsetDays(1) } }] },
      { id: 'user-renews-in-5d', events: [{ properties: { renewal_at: isoOffsetDays(5) } }] },
    ];
    const prisma = makePrisma(users);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(2);
    expect(result.every((r) => r.ruleName === 'renewal_reminder')).toBe(true);
  });

  it('excludes users whose renewal is further out than the window', async () => {
    const users: FakeUser[] = [
      // 30 days out — way past the default 7-day window.
      { id: 'user-far-renewal', events: [{ properties: { renewal_at: isoOffsetDays(30) } }] },
    ];
    const prisma = makePrisma(users);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users whose renewal is already in the past', async () => {
    const users: FakeUser[] = [
      // Renewal already happened — past_due / cancelled territory; not our problem.
      { id: 'user-past-renewal', events: [{ properties: { renewal_at: isoOffsetDays(-2) } }] },
    ];
    const prisma = makePrisma(users);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('handles missing or malformed renewal_at gracefully', async () => {
    const users: FakeUser[] = [
      { id: 'user-no-prop', events: [{ properties: {} }] },
      { id: 'user-bad-iso', events: [{ properties: { renewal_at: 'not-a-date' } }] },
      { id: 'user-non-string', events: [{ properties: { renewal_at: 12345 } }] },
    ];
    const prisma = makePrisma(users);

    const result = await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('queries Prisma with the cooldown filter', async () => {
    const prisma = makePrisma([]);

    await renewalReminderRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    type Where = {
      lifecycleStage: { in: string[] };
      events: { some: { name: string } };
      drafts: { none: { triggerRule: string; createdAt: { gte: Date } } };
    };
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [[{ where: Where }]];
    expect(firstCallArgs[0].where.lifecycleStage).toEqual({ in: ['activated', 'converted'] });
    expect(firstCallArgs[0].where.events.some.name).toBe('subscription_changed');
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
