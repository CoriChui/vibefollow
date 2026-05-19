/**
 * conversionPushRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Specs drive the matcher via the canonical `trial_started` event —
 * trial day is derived from `occurredAt`, no `is_on_trial` /
 * `trial_started_at` traits involved. Stage target is `trial`, not
 * `activated` (post-Tier-1 cascade rewrite).
 */

import { DateTime } from 'luxon';
import { conversionPushRule } from './conversion-push.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

interface FakeUser {
  id: string;
}

interface FakeTrialStartRow {
  trackedUserId: string;
  _max: { occurredAt: Date | null };
}

function makePrisma(users: FakeUser[], trialStarts: FakeTrialStartRow[]) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
    event: {
      groupBy: jest.fn().mockResolvedValue(trialStarts),
    },
  };
}

const defaultPredicate = defaultPredicateFor('conversion_push');

describe('conversionPushRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns trial-stage users between trial day 5 and 10', async () => {
    // trial_started 7 days ago → trial day 8 ✓
    const startedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 7 }).toJSDate();
    const prisma = makePrisma(
      [{ id: 'user-day8' }],
      [{ trackedUserId: 'user-day8', _max: { occurredAt: startedAt } }],
    );

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ trackedUserId: 'user-day8', ruleName: 'conversion_push' });
  });

  it('excludes users without a trial_started event', async () => {
    const prisma = makePrisma([{ id: 'user-no-trial' }], []);

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users in trial days 1-4 (too early)', async () => {
    // 3 days ago → trial day 4 ✗
    const startedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 3 }).toJSDate();
    const prisma = makePrisma(
      [{ id: 'user-too-early' }],
      [{ trackedUserId: 'user-too-early', _max: { occurredAt: startedAt } }],
    );

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users past trial day 10 (too late)', async () => {
    // 11 days ago → trial day 12 ✗
    const startedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 11 }).toJSDate();
    const prisma = makePrisma(
      [{ id: 'user-too-late' }],
      [{ trackedUserId: 'user-too-late', _max: { occurredAt: startedAt } }],
    );

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('includes user on exactly trial day 5 (lower boundary)', async () => {
    // 4 days and 1 second ago → trial day 5 ✓
    const startedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 4, seconds: 1 }).toJSDate();
    const prisma = makePrisma(
      [{ id: 'user-day5' }],
      [{ trackedUserId: 'user-day5', _max: { occurredAt: startedAt } }],
    );

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
  });

  it('targets `trial` stage, not `activated` (post-Tier-1 cascade)', async () => {
    const prisma = makePrisma([], []);

    await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.trackedUser.findMany.mock.calls as [
      [{ where: { lifecycleStage: string } }],
    ];
    expect(firstCallArgs[0].where.lifecycleStage).toBe('trial');
  });
});
