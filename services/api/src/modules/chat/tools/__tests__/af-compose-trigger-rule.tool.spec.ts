/**
 * Unit tests for af_compose_trigger_rule tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afComposeTriggerRuleTool } from '../af-compose-trigger-rule.tool.js';
import { AgentActionWriter } from '../../agent-action-writer.service.js';
import type { ChatToolServices } from '../../chat.types.js';

// ── Shared helpers ─────────────────────────────────────────────────────────────

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: 'idem-1',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

const VALID_DSL = {
  lifecycleStage: { eq: 'trial' },
};

function makeTriggerRuleServices(overrides: Partial<ChatToolServices> = {}): ChatToolServices {
  const aggregateMock = jest.fn().mockResolvedValue({ _max: { priority: 5 } });
  const createMock = jest.fn().mockResolvedValue({
    id: 'rule-uuid-1',
    name: 'Trial Users',
    kind: 'custom_segment',
    priority: 6,
    enabled: true,
    audienceSize: 42,
    lastDryRunAt: new Date(),
    lastDryRunCount: 42,
  });

  const txMock = {
    triggerRuleConfig: {
      aggregate: aggregateMock,
      create: createMock,
    },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
  };

  const dryRunCountMock = {
    dryRunCount: jest.fn().mockResolvedValue({ audienceSize: 42, more: false, took_ms: 12 }),
  };

  const agentActionWriter = new AgentActionWriter(prismaMock as never);

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    dryRunCount: dryRunCountMock as never,
    agentActionWriter,
    ...overrides,
  };
}

// ── Metadata ──────────────────────────────────────────────────────────────────

describe('af_compose_trigger_rule tool metadata', () => {
  it('has correct name and flags', () => {
    expect(afComposeTriggerRuleTool.name).toBe('af_compose_trigger_rule');
    expect(afComposeTriggerRuleTool.destructive).toBe(true);
    expect(afComposeTriggerRuleTool.confirmationRequired).toBe(true);
    expect(afComposeTriggerRuleTool.idempotencyRequired).toBe(true);
    expect(afComposeTriggerRuleTool.scopes).toContain('trigger_rules:write');
  });
});

// ── Happy path ────────────────────────────────────────────────────────────────

describe('af_compose_trigger_rule handler', () => {
  it('inserts a custom_segment row and returns ruleId + audienceSize + agentActionId', async () => {
    const services = makeTriggerRuleServices();
    const ctx = makeCtx(services);

    const result = await afComposeTriggerRuleTool.handler(
      { name: 'Trial Users', predicateDsl: VALID_DSL },
      ctx,
    );

    expect((result as { ruleId: string }).ruleId).toBe('rule-uuid-1');
    expect((result as { audienceSize: number }).audienceSize).toBe(42);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('calls dryRunCount with the predicateDsl', async () => {
    const services = makeTriggerRuleServices();
    const ctx = makeCtx(services);

    await afComposeTriggerRuleTool.handler({ name: 'Trial Users', predicateDsl: VALID_DSL }, ctx);

    expect(services.dryRunCount!.dryRunCount).toHaveBeenCalledWith('proj-1', VALID_DSL);
  });

  it('uses provided priority instead of computing next', async () => {
    const txMock = {
      triggerRuleConfig: {
        aggregate: jest.fn().mockResolvedValue({ _max: { priority: 5 } }),
        create: jest.fn().mockResolvedValue({
          id: 'rule-2',
          name: 'My Rule',
          kind: 'custom_segment',
          priority: 99,
          enabled: true,
          audienceSize: 10,
        }),
      },
      agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-2' }) },
    };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      dryRunCount: {
        dryRunCount: jest.fn().mockResolvedValue({ audienceSize: 10, more: false, took_ms: 5 }),
      } as never,
      agentActionWriter: new AgentActionWriter(prismaMock as never),
    };
    const ctx = makeCtx(services);

    await afComposeTriggerRuleTool.handler(
      { name: 'My Rule', predicateDsl: VALID_DSL, priority: 99 },
      ctx,
    );

    // aggregate should NOT be called since priority was provided
    expect(txMock.triggerRuleConfig.aggregate).not.toHaveBeenCalled();
    expect(txMock.triggerRuleConfig.create).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect.objectContaining({ data: expect.objectContaining({ priority: 99 }) }),
    );
  });

  it('returns needs_index_warning for traits-only predicate', async () => {
    const services = makeTriggerRuleServices();
    const ctx = makeCtx(services);

    const result = await afComposeTriggerRuleTool.handler(
      { name: 'Traits Rule', predicateDsl: { traits: { plan: { eq: 'pro' } } } },
      ctx,
    );

    expect((result as { error: { code: string } }).error.code).toBe('needs_index_warning');
    // dryRunCount should not be called
    expect(services.dryRunCount!.dryRunCount).not.toHaveBeenCalled();
  });

  it('throws if dryRunCount service is not wired', async () => {
    const ctx = makeCtx({ agentActionWriter: {} as never, prisma: {} as never });

    await expect(
      afComposeTriggerRuleTool.handler({ name: 'Test', predicateDsl: VALID_DSL }, ctx),
    ).rejects.toThrow('dryRunCount service is required');
  });

  it('throws if agentActionWriter is not wired', async () => {
    const ctx = makeCtx({
      dryRunCount: { dryRunCount: jest.fn() } as never,
      prisma: {} as never,
    });

    await expect(
      afComposeTriggerRuleTool.handler({ name: 'Test', predicateDsl: VALID_DSL }, ctx),
    ).rejects.toThrow('agentActionWriter service is required');
  });

  it('sets templateId when provided', async () => {
    const txMock = {
      triggerRuleConfig: {
        aggregate: jest.fn().mockResolvedValue({ _max: { priority: 0 } }),
        create: jest.fn().mockResolvedValue({
          id: 'rule-3',
          name: 'With Template',
          kind: 'custom_segment',
          priority: 1,
          enabled: true,
          audienceSize: 5,
        }),
      },
      agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-3' }) },
    };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      dryRunCount: {
        dryRunCount: jest.fn().mockResolvedValue({ audienceSize: 5, more: false, took_ms: 3 }),
      } as never,
      agentActionWriter: new AgentActionWriter(prismaMock as never),
    };
    const ctx = makeCtx(services);
    const templateId = '00000000-0000-4000-8000-000000000099';

    await afComposeTriggerRuleTool.handler(
      { name: 'With Template', predicateDsl: VALID_DSL, templateId },
      ctx,
    );

    expect(txMock.triggerRuleConfig.create).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect.objectContaining({ data: expect.objectContaining({ templateId }) }),
    );
  });
});
