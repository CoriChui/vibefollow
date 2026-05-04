/**
 * welcomeRule unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { welcomeRule } from './welcome.rule.js';
import { defaultPredicateFor } from './predicate-types.js';

function makePrisma(users: Array<{ id: string }>) {
  return {
    trackedUser: {
      findMany: jest.fn().mockResolvedValue(users),
    },
  };
}

const defaultPredicate = defaultPredicateFor('welcome');

describe('welcomeRule', () => {
  beforeEach(() => jest.clearAllMocks());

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
            drafts: { none: { triggerRule: string } };
          };
        },
      ],
    ];
    expect(firstCallArgs[0].where.projectId).toBe('project-1');
    // Welcome targets both signed_up AND trial — products that fire trial_started
    // near signup transition users into 'trial' before this hourly cron runs.
    expect(firstCallArgs[0].where.lifecycleStage).toEqual({ in: ['signed_up', 'trial'] });
    expect(firstCallArgs[0].where.drafts).toEqual({ none: { triggerRule: 'welcome' } });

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
});
