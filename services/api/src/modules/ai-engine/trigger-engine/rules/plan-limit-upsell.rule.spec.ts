/**
 * planLimitUpsellRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { planLimitUpsellRule } from './plan-limit-upsell.rule.js';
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

const defaultPredicate = defaultPredicateFor('plan_limit_upsell');

describe('planLimitUpsellRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns users whose most recent usage_warning is at or above the threshold', async () => {
    const users: FakeUser[] = [
      { id: 'user-at-threshold', events: [{ properties: { usagePercent: 80 } }] },
      { id: 'user-above-threshold', events: [{ properties: { usagePercent: 95 } }] },
    ];
    const prisma = makePrisma(users);

    const result = await planLimitUpsellRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(2);
    expect(result.map((r) => r.trackedUserId)).toEqual([
      'user-at-threshold',
      'user-above-threshold',
    ]);
    expect(result.every((r) => r.ruleName === 'plan_limit_upsell')).toBe(true);
  });

  it('excludes users whose latest usage event is below the threshold', async () => {
    const users: FakeUser[] = [
      { id: 'user-low-usage', events: [{ properties: { usagePercent: 50 } }] },
      { id: 'user-just-below', events: [{ properties: { usagePercent: 79 } }] },
    ];
    const prisma = makePrisma(users);

    const result = await planLimitUpsellRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('coerces string usagePercent property to a number', async () => {
    // Some clients double-encode numbers as strings via lazy JSON serialisers.
    const users: FakeUser[] = [
      { id: 'user-string-90', events: [{ properties: { usagePercent: '90' } }] },
    ];
    const prisma = makePrisma(users);

    const result = await planLimitUpsellRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
  });

  it('treats missing usagePercent as ineligible (does not crash)', async () => {
    const users: FakeUser[] = [
      { id: 'user-no-prop', events: [{ properties: {} }] },
      { id: 'user-bad-type', events: [{ properties: { usagePercent: 'oops' } }] },
    ];
    const prisma = makePrisma(users);

    const result = await planLimitUpsellRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('queries Prisma with the configured event name + cooldown filter', async () => {
    const prisma = makePrisma([]);

    await planLimitUpsellRule({
      projectId: 'project-1',
      predicate: { ...defaultPredicate, usageEventName: 'limit_warning_50pct' },
      prisma: prisma as never,
    });

    type Where = {
      lifecycleStage: { in: string[] };
      events: { some: { name: string; occurredAt: { gte: Date } } };
      drafts: {
        none: { triggerRule: string; createdAt: { gte: Date } };
      };
    };
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [[{ where: Where }]];
    expect(firstCallArgs[0].where.lifecycleStage).toEqual({ in: ['activated', 'converted'] });
    expect(firstCallArgs[0].where.events.some.name).toBe('limit_warning_50pct');
    // Lookback bound must be exactly `now - lookbackHours`.
    const expectedLookback = DateTime.fromJSDate(FIXED_NOW)
      .minus({ hours: defaultPredicate.lookbackHours })
      .toJSDate();
    expect(firstCallArgs[0].where.events.some.occurredAt.gte.getTime()).toBeCloseTo(
      expectedLookback.getTime(),
      -2,
    );
    // Cooldown bound: `now - cooldownDays`.
    const expectedCooldown = DateTime.fromJSDate(FIXED_NOW)
      .minus({ days: defaultPredicate.cooldownDays })
      .toJSDate();
    expect(firstCallArgs[0].where.drafts.none.triggerRule).toBe('plan_limit_upsell');
    expect(firstCallArgs[0].where.drafts.none.createdAt.gte.getTime()).toBeCloseTo(
      expectedCooldown.getTime(),
      -2,
    );
  });
});
