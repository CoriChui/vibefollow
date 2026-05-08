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

/**
 * In-memory store simulating TriggerRuleConfig + Sequence rows. The seed
 * function now also creates a default Sequence per rule (auto-attached
 * via triggerRuleConfigId), so the mock has to model both tables.
 */
function makeMemoryPrisma(initialRows: Array<Record<string, unknown>> = []) {
  const rows = [...initialRows];
  const sequenceRows: Array<Record<string, unknown>> = [];

  return {
    triggerRuleConfig: {
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: { projectId: string; kind: string } }) => {
          const found = rows.find((r) => r.projectId === where.projectId && r.kind === where.kind);
          return Promise.resolve(found ? { id: found.id } : null);
        }),
      create: jest
        .fn()
        .mockImplementation(
          ({ data, select }: { data: Record<string, unknown>; select?: { id: boolean } }) => {
            const row = { id: `row-${rows.length}`, ...data };
            rows.push(row);
            // The seed function now uses `select: { id: true }` on the create —
            // mirror that selection.
            return Promise.resolve(select?.id ? { id: row.id } : row);
          },
        ),
    },
    sequence: {
      findFirst: jest
        .fn()
        .mockImplementation(
          ({ where }: { where: { projectId: string; triggerRuleConfigId: string } }) => {
            const found = sequenceRows.find(
              (s) =>
                s.projectId === where.projectId &&
                s.triggerRuleConfigId === where.triggerRuleConfigId,
            );
            return Promise.resolve(found ? { id: found.id } : null);
          },
        ),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `seq-${sequenceRows.length}`, ...data };
        sequenceRows.push(row);
        return Promise.resolve(row);
      }),
    },
    _rows: rows,
    _sequenceRows: sequenceRows,
  };
}

describe('seedDefaultRuleConfigsForProject', () => {
  const PROJECT_ID = 'project-test-001';

  it('creates one row per kind in STANDARD_RULE_PRIORITY_ORDER on first run', async () => {
    const prisma = makeMemoryPrisma();

    const results = await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);

    expect(results).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
    expect(results.every((r) => r.action === 'created')).toBe(true);
    expect(results.every((r) => r.sequenceAction === 'created')).toBe(true);
    expect(prisma._rows).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
    // One default sequence per rule kind, attached via triggerRuleConfigId.
    expect(prisma._sequenceRows).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
    for (const seq of prisma._sequenceRows) {
      expect(seq.status).toBe('active');
      expect(seq.triggerRuleConfigId).toBeTruthy();
    }
  });

  it('is idempotent — second run yields 0 new rows or sequences', async () => {
    const prisma = makeMemoryPrisma();

    await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);
    const secondResults = await seedDefaultRuleConfigsForProject(PROJECT_ID, prisma as never);

    expect(secondResults.every((r) => r.action === 'skipped')).toBe(true);
    expect(secondResults.every((r) => r.sequenceAction === 'skipped')).toBe(true);
    expect(prisma._rows).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
    expect(prisma._sequenceRows).toHaveLength(STANDARD_RULE_PRIORITY_ORDER.length);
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
