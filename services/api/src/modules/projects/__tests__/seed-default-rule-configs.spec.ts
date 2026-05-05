/**
 * seedDefaultRuleConfigsForProject unit tests.
 *
 * Covers:
 *   - Idempotency: running twice produces 0 new rows on the second run.
 *   - Preservation: existing predicateJson edits are not overwritten.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { seedDefaultRuleConfigsForProject } from '../projects.service.js';
import {
  STANDARD_RULE_PRIORITY_ORDER,
  defaultPredicateFor,
} from '../../ai-engine/trigger-engine/rules/index.js';
import { TriggerRuleKind } from '@ai-revenue-manager/shared';

/** In-memory store simulating TriggerRuleConfig rows. */
function makeMemoryPrisma(initialRows: Array<Record<string, unknown>> = []) {
  const rows = [...initialRows];

  return {
    triggerRuleConfig: {
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: { projectId: string; kind: string } }) => {
          const found = rows.find((r) => r.projectId === where.projectId && r.kind === where.kind);
          return Promise.resolve(found ? { id: found.id } : null);
        }),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `row-${rows.length}`, ...data };
        rows.push(row);
        return Promise.resolve(row);
      }),
    },
    _rows: rows,
  };
}

describe('seedDefaultRuleConfigsForProject', () => {
  const PROJECT_ID = 'project-test-001';

  it('creates one row per kind in STANDARD_RULE_PRIORITY_ORDER on first run', async () => {
    const prisma = makeMemoryPrisma();

    const results = await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);

    expect(results).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
    expect(results.every((r) => r.action === 'created')).toBe(true);
    expect(prisma._rows).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
  });

  it('is idempotent — second run yields 0 new rows', async () => {
    const prisma = makeMemoryPrisma();

    await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);
    const secondResults = await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);

    expect(secondResults.every((r) => r.action === 'skipped')).toBe(true);
    expect(prisma._rows).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
  });

  it('seeds in STANDARD_RULE_PRIORITY_ORDER order with sequential priorities', async () => {
    const prisma = makeMemoryPrisma();

    await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);

    STANDARD_RULE_PRIORITY_ORDER.forEach((kind, i) => {
      const row = prisma._rows[i];
      expect(row.kind).toBe(kind);
      expect(row.priority).toBe(i + 1);
      expect(row.enabled).toBe(true);
    });
  });

  it('preserves existing predicateJson on rows that already exist', async () => {
    // Pre-seed a welcome row with a custom predicate.
    const customPredicate = { withinHours: 99 };
    const existingRows = [
      {
        id: 'existing-welcome',
        projectId: PROJECT_ID,
        kind: 'welcome' as TriggerRuleKind,
        enabled: true,
        priority: 1,
        predicateJson: customPredicate,
      },
    ];
    const prisma = makeMemoryPrisma(existingRows);

    const results = await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);

    const welcomeResult = results.find((r) => r.kind === 'welcome');
    expect(welcomeResult?.action).toBe('skipped');

    // The existing row's predicateJson was NOT overwritten.
    const welcomeRow = prisma._rows.find((r) => r.kind === 'welcome');
    expect(welcomeRow?.predicateJson).toEqual(customPredicate);
  });

  it('seeds correct default predicate values for each kind', async () => {
    const prisma = makeMemoryPrisma();

    await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);

    for (const kind of STANDARD_RULE_PRIORITY_ORDER) {
      const row = prisma._rows.find((r) => r.kind === kind);
      expect(row).toBeDefined();
      expect(row?.predicateJson).toEqual(defaultPredicateFor(kind));
    }
  });
});
