/**
 * trialUrgencyRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Specs drive the matcher with the SDK's canonical contract — a
 * `trial_started` event whose `properties.trialDays` is set by
 * `users.trialStarted(userId, { trialDays })`. Trial-end is derived
 * inside the matcher; no `trial_ends_at` trait is involved.
 */

import { DateTime } from 'luxon';
import { trialUrgencyRule } from './trial-urgency.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

interface FakeUser {
  id: string;
  events: Array<{ occurredAt: Date; properties: Record<string, unknown> }>;
}

function makePrisma(users: FakeUser[]) {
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

  it('returns users whose trial ends within 48h (derived from trial_started + trialDays)', async () => {
    // Trial started 6 days ago with trialDays=7 → ends 24h from now ✓
    const started = DateTime.fromJSDate(FIXED_NOW).minus({ days: 6 }).toJSDate();
    const prisma = makePrisma([
      { id: 'user-expiring', events: [{ occurredAt: started, properties: { trialDays: 7 } }] },
    ]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ trackedUserId: 'user-expiring', ruleName: 'trial_expiring' });
  });

  it('excludes users whose trial has already expired', async () => {
    // Started 8 days ago, trialDays=7 → ended 24h ago ✗
    const started = DateTime.fromJSDate(FIXED_NOW).minus({ days: 8 }).toJSDate();
    const prisma = makePrisma([
      { id: 'user-expired', events: [{ occurredAt: started, properties: { trialDays: 7 } }] },
    ]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users whose trial ends after the 48h window', async () => {
    // Started just now, trialDays=14 → 14 days out ✗
    const started = FIXED_NOW;
    const prisma = makePrisma([
      { id: 'user-far', events: [{ occurredAt: started, properties: { trialDays: 14 } }] },
    ]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users with missing or invalid trialDays property', async () => {
    const prisma = makePrisma([
      { id: 'user-no-prop', events: [{ occurredAt: FIXED_NOW, properties: {} }] },
      {
        id: 'user-bad-prop',
        events: [{ occurredAt: FIXED_NOW, properties: { trialDays: 'seven' } }],
      },
      { id: 'user-no-event', events: [] },
    ]);

    const result = await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('only targets trial-stage users (post-conversion, cancelled, terminal excluded)', async () => {
    const prisma = makePrisma([]);

    await trialUrgencyRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    type Where = {
      lifecycleStage: string;
      events: { some: { name: string } };
    };
    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [[{ where: Where }]];
    // After the Tier-1 cascade, `trial` is the only persisted pre-conversion
    // stage for paying customers. Targeting it directly avoids needing a
    // `notIn` list and ensures the matcher only emails users who haven't
    // either converted or fallen off the trial.
    expect(firstCallArgs[0].where.lifecycleStage).toBe('trial');
    expect(firstCallArgs[0].where.events.some.name).toBe('trial_started');
  });
});
