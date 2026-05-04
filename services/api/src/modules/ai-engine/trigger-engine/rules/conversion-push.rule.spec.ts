/**
 * conversionPushRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { conversionPushRule } from './conversion-push.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

function makePrisma(users: Array<{ id: string; traits: Record<string, unknown> }>) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('feature_highlight');

describe('conversionPushRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns activated users on trial, day 5-10', async () => {
    // trial started 7 days ago → trial day 8 ✓
    const trialStartedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 7 }).toISO();
    const prisma = makePrisma([
      { id: 'user-trial-day8', traits: { is_on_trial: true, trial_started_at: trialStartedAt } },
    ]);

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ trackedUserId: 'user-trial-day8', ruleName: 'feature_highlight' });
  });

  it('excludes users not on trial', async () => {
    const trialStartedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 7 }).toISO();
    const prisma = makePrisma([
      { id: 'user-no-trial', traits: { is_on_trial: false, trial_started_at: trialStartedAt } },
    ]);

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users in trial days 1-4 (too early)', async () => {
    // trial started 3 days ago → trial day 4 ✗
    const trialStartedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 3 }).toISO();
    const prisma = makePrisma([
      { id: 'user-too-early', traits: { is_on_trial: true, trial_started_at: trialStartedAt } },
    ]);

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users past trial day 10 (too late)', async () => {
    // trial started 11 days ago → trial day 12 ✗
    const trialStartedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 11 }).toISO();
    const prisma = makePrisma([
      { id: 'user-too-late', traits: { is_on_trial: true, trial_started_at: trialStartedAt } },
    ]);

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('excludes users with missing or invalid trial_started_at', async () => {
    const prisma = makePrisma([
      { id: 'user-no-date', traits: { is_on_trial: true } },
      { id: 'user-bad-date', traits: { is_on_trial: true, trial_started_at: 'not-a-date' } },
    ]);

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('includes user on exactly trial day 5 (lower boundary)', async () => {
    // 4 days and 1 second ago → trial day 5 ✓
    const trialStartedAt = DateTime.fromJSDate(FIXED_NOW).minus({ days: 4, seconds: 1 }).toISO();
    const prisma = makePrisma([
      { id: 'user-day5', traits: { is_on_trial: true, trial_started_at: trialStartedAt } },
    ]);

    const result = await conversionPushRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
  });
});
