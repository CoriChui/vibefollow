/**
 * paymentFailedRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { paymentFailedRule } from './payment-failed.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

function makePrisma(opts: {
  events?: Array<{ trackedUserId: string }>;
  drafts?: Array<{ trackedUserId: string }>;
  users?: Array<{ id: string }>;
}) {
  return {
    event: {
      findMany: jest.fn().mockResolvedValue(opts.events ?? []),
    },
    draft: {
      findMany: jest.fn().mockResolvedValue(opts.drafts ?? []),
    },
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(opts.users ?? []),
    },
  };
}

const defaultPredicate = defaultPredicateFor('payment_failed');

describe('paymentFailedRule', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('returns users with payment_failed event in last 24h and no existing draft', async () => {
    const prisma = makePrisma({
      events: [{ trackedUserId: 'user-1' }],
      drafts: [],
      users: [{ id: 'user-1' }],
    });

    const result = await paymentFailedRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ trackedUserId: 'user-1', ruleName: 'payment_failed' });
  });

  it('excludes users who already have an payment_failed draft in the last 24h', async () => {
    const prisma = makePrisma({
      events: [{ trackedUserId: 'user-1' }],
      drafts: [{ trackedUserId: 'user-1' }],
      users: [],
    });

    const result = await paymentFailedRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
  });

  it('returns empty array when no payment_failed events in last 24h', async () => {
    const prisma = makePrisma({ events: [] });

    const result = await paymentFailedRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    expect(result).toHaveLength(0);
    // Should not query drafts or users when no events found.
    expect(prisma.draft.findMany).not.toHaveBeenCalled();
  });

  it('queries event table for payment_failed event name', async () => {
    const prisma = makePrisma({ events: [] });

    await paymentFailedRule({
      projectId: 'project-1',
      predicate: defaultPredicate,
      prisma: prisma as never,
    });

    const [firstCallArgs] = prisma.event.findMany.mock.calls as [
      [{ where: { name: string; projectId: string } }],
    ];
    expect(firstCallArgs[0].where.name).toBe('payment_failed');
    expect(firstCallArgs[0].where.projectId).toBe('project-1');
  });
});
