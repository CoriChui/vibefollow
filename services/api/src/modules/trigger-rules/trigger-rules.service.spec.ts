/**
 * Unit tests for TriggerRulesService.
 * Prisma and DryRunCountService are mocked; no database required.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TriggerRulesService } from './trigger-rules.service.js';
import type { DryRunCountService } from './dry-run-count.service.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const NOW = new Date('2026-05-04T22:00:00.000Z');

function makeRow(
  overrides: Partial<{
    id: string;
    projectId: string;
    kind: string;
    name: string;
    enabled: boolean;
    priority: number;
    predicateJson: unknown;
    audienceSize: number | null;
    lastDryRunAt: Date | null;
    lastDryRunCount: number | null;
    templateId: string | null;
    cloneOfRuleId: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> = {},
) {
  return {
    id: 'rule-1',
    projectId: 'proj-1',
    kind: 'welcome',
    name: 'Welcome',
    enabled: true,
    priority: 1,
    predicateJson: {},
    audienceSize: null,
    lastDryRunAt: null,
    lastDryRunCount: null,
    templateId: null,
    cloneOfRuleId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makePrisma(overrides: Record<string, unknown> = {}) {
  return {
    triggerRuleConfig: {
      findMany: jest.fn().mockResolvedValue([makeRow()]),
      findFirst: jest.fn().mockResolvedValue(makeRow()),
      update: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...makeRow(), ...data, updatedAt: NOW }),
        ),
      delete: jest.fn().mockResolvedValue({}),
      ...overrides,
    },
  };
}

function makeDryRunSvc(result = { audienceSize: 42, more: false, took_ms: 10 }) {
  return {
    dryRunCount: jest.fn().mockResolvedValue(result),
  } as unknown as DryRunCountService;
}

function makeService(
  prismaOverrides: Record<string, unknown> = {},
  dryRunResult?: { audienceSize: number; more: boolean; took_ms: number },
) {
  const prisma = makePrisma(prismaOverrides);
  const dryRun = makeDryRunSvc(dryRunResult);
  const svc = new TriggerRulesService(prisma as never, dryRun);
  return { svc, prisma, dryRun };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('TriggerRulesService.list', () => {
  it('returns rows sorted by priority with empty cloneHistory when no clones', async () => {
    const { svc, prisma } = makeService();
    prisma.triggerRuleConfig.findMany.mockResolvedValueOnce([
      makeRow({ id: 'r1', priority: 1 }),
      makeRow({ id: 'r2', priority: 2 }),
    ]);

    const result = await svc.list('proj-1');
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('r1');
    expect(result[0].cloneHistory).toEqual([]);
  });

  it('builds cloneHistory correctly', async () => {
    const { svc, prisma } = makeService();
    prisma.triggerRuleConfig.findMany.mockResolvedValueOnce([
      makeRow({ id: 'parent', priority: 1, kind: 'welcome', cloneOfRuleId: null }),
      makeRow({ id: 'child', priority: 9, kind: 'custom_segment', cloneOfRuleId: 'parent' }),
    ]);

    const result = await svc.list('proj-1');
    const parent = result.find((r) => r.id === 'parent')!;
    expect(parent.cloneHistory).toHaveLength(1);
    expect(parent.cloneHistory[0].id).toBe('child');

    const child = result.find((r) => r.id === 'child')!;
    expect(child.cloneHistory).toEqual([]);
  });
});

describe('TriggerRulesService.patch', () => {
  it('updates enabled on a standard rule', async () => {
    const { svc } = makeService();
    const result = await svc.patch('proj-1', 'rule-1', { enabled: false });
    expect(result.id).toBe('rule-1');
  });

  it('rejects predicateJson update on standard rule', async () => {
    const { svc } = makeService();
    await expect(
      svc.patch('proj-1', 'rule-1', {
        predicateJson: { lifecycleStage: { eq: 'trial' } },
      }),
    ).rejects.toThrow(BadRequestException);

    try {
      await svc.patch('proj-1', 'rule-1', { predicateJson: {} });
    } catch (e) {
      expect((e as BadRequestException).getResponse()).toMatchObject({
        code: 'standard_rule_predicate_immutable',
      });
    }
  });

  it('allows predicateJson update on custom_segment rule', async () => {
    const { svc, prisma } = makeService();
    prisma.triggerRuleConfig.findFirst.mockResolvedValueOnce(makeRow({ kind: 'custom_segment' }));
    // Should not throw
    await expect(
      svc.patch('proj-1', 'rule-1', {
        predicateJson: { lifecycleStage: { eq: 'trial' } },
      }),
    ).resolves.toBeDefined();
  });

  it('throws 404 when rule not found', async () => {
    const { svc, prisma } = makeService();
    prisma.triggerRuleConfig.findFirst.mockResolvedValueOnce(null);
    await expect(svc.patch('proj-1', 'nonexistent', {})).rejects.toThrow(NotFoundException);
  });
});

describe('TriggerRulesService.delete', () => {
  it('deletes a custom_segment rule', async () => {
    const { svc, prisma } = makeService();
    prisma.triggerRuleConfig.findFirst.mockResolvedValueOnce(makeRow({ kind: 'custom_segment' }));
    await expect(svc.delete('proj-1', 'rule-1')).resolves.toBeUndefined();
    expect(prisma.triggerRuleConfig.delete).toHaveBeenCalledWith({ where: { id: 'rule-1' } });
  });

  it('refuses to delete a standard rule', async () => {
    const { svc } = makeService(); // default kind is 'welcome' (standard)
    await expect(svc.delete('proj-1', 'rule-1')).rejects.toThrow(BadRequestException);

    try {
      await svc.delete('proj-1', 'rule-1');
    } catch (e) {
      expect((e as BadRequestException).getResponse()).toMatchObject({
        code: 'standard_rule_not_deletable',
      });
    }
  });

  it('throws 404 when rule not found', async () => {
    const { svc, prisma } = makeService();
    prisma.triggerRuleConfig.findFirst.mockResolvedValueOnce(null);
    await expect(svc.delete('proj-1', 'nonexistent')).rejects.toThrow(NotFoundException);
  });
});

describe('TriggerRulesService.dryRun', () => {
  it('returns audienceSize and updates lastDryRunAt', async () => {
    const { svc, prisma, dryRun } = makeService({}, { audienceSize: 55, more: false, took_ms: 20 });
    prisma.triggerRuleConfig.findFirst.mockResolvedValueOnce(makeRow({ kind: 'custom_segment' }));

    const result = await svc.dryRun('proj-1', 'rule-1');
    expect(result.audienceSize).toBe(55);
    expect(dryRun.dryRunCount).toHaveBeenCalled();
    expect(prisma.triggerRuleConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ lastDryRunCount: 55 }),
      }),
    );
  });

  it('throws 404 when rule not found', async () => {
    const { svc, prisma } = makeService();
    prisma.triggerRuleConfig.findFirst.mockResolvedValueOnce(null);
    await expect(svc.dryRun('proj-1', 'nonexistent')).rejects.toThrow(NotFoundException);
  });
});
