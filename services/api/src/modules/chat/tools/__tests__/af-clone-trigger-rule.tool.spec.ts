/**
 * Unit tests for af_clone_trigger_rule tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afCloneTriggerRuleTool } from '../af-clone-trigger-rule.tool.js';
import { AgentActionWriter } from '../../agent-action-writer.service.js';
import type { ChatToolServices } from '../../chat.types.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: 'idem-clone',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

function makeCloneServices(
  sourceRow: Record<string, unknown> | null = {
    id: 'rule-source',
    kind: 'welcome',
    name: 'Welcome',
    predicateJson: { lifecycleStage: { eq: 'new' } },
    templateId: null,
    priority: 1,
  },
): ChatToolServices {
  const aggregateMock = jest.fn().mockResolvedValue({ _max: { priority: 8 } });
  const createMock = jest.fn().mockResolvedValue({
    id: 'rule-clone-1',
    name: 'Welcome (Clone)',
    kind: 'custom_segment',
    priority: 9,
    enabled: false,
    audienceSize: null,
  });

  const txMock = {
    triggerRuleConfig: {
      aggregate: aggregateMock,
      create: createMock,
    },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-clone-1' }) },
  };
  const prismaMock = {
    triggerRuleConfig: {
      findFirst: jest.fn().mockResolvedValue(sourceRow),
    },
    $transaction: jest
      .fn()
      .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
  };

  const agentActionWriter = new AgentActionWriter(prismaMock as never);

  return {
    trackedUsers: {} as ChatToolServices['trackedUsers'],
    rag: {} as ChatToolServices['rag'],
    embedding: {} as ChatToolServices['embedding'],
    prisma: prismaMock as never,
    agentActionWriter,
  };
}

// ── Metadata ──────────────────────────────────────────────────────────────────

describe('af_clone_trigger_rule metadata', () => {
  it('has correct name and flags', () => {
    expect(afCloneTriggerRuleTool.name).toBe('af_clone_trigger_rule');
    expect(afCloneTriggerRuleTool.destructive).toBe(true);
    expect(afCloneTriggerRuleTool.confirmationRequired).toBe(true);
    expect(afCloneTriggerRuleTool.idempotencyRequired).toBe(true);
    expect(afCloneTriggerRuleTool.scopes).toContain('trigger_rules:write');
  });
});

// ── Handler ───────────────────────────────────────────────────────────────────

describe('af_clone_trigger_rule handler', () => {
  it('clones a standard rule into a custom_segment row and returns ruleId', async () => {
    const services = makeCloneServices();
    const ctx = makeCtx(services);

    const result = await afCloneTriggerRuleTool.handler(
      { ruleId: 'rule-source', newName: 'Welcome (Clone)' },
      ctx,
    );

    expect((result as { ruleId: string }).ruleId).toBe('rule-clone-1');
    expect((result as { name: string }).name).toBe('Welcome (Clone)');
    expect((result as { enabled: boolean }).enabled).toBe(false);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('cloned row starts as disabled (enabled: false)', async () => {
    const services = makeCloneServices();
    const txMock = (services.prisma as unknown as { $transaction: jest.Mock }).$transaction;
    let createCalledWith: unknown;

    // Intercept the create call
    const origTx = txMock.getMockImplementation();
    txMock.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      const fakeTx = {
        triggerRuleConfig: {
          aggregate: jest.fn().mockResolvedValue({ _max: { priority: 1 } }),
          create: jest.fn().mockImplementation((args: unknown) => {
            createCalledWith = args;
            return Promise.resolve({
              id: 'rule-new',
              name: 'Clone',
              kind: 'custom_segment',
              priority: 2,
              enabled: false,
            });
          }),
        },
        agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
      };
      return cb(fakeTx);
    });

    const ctx = makeCtx(services);
    await afCloneTriggerRuleTool.handler({ ruleId: 'rule-source', newName: 'Clone' }, ctx);

    expect((createCalledWith as { data: { enabled: boolean } })?.data?.enabled).toBe(false);

    // Restore
    if (origTx) txMock.mockImplementation(origTx);
  });

  it('applies predicateOverride by merging top-level fields', async () => {
    const txMock = {
      triggerRuleConfig: {
        aggregate: jest.fn().mockResolvedValue({ _max: { priority: 1 } }),
        create: jest.fn().mockResolvedValue({
          id: 'rule-override',
          name: 'Override Clone',
          kind: 'custom_segment',
          priority: 2,
          enabled: false,
        }),
      },
      agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
    };
    const prismaMock = {
      triggerRuleConfig: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rule-source',
          kind: 'welcome',
          name: 'Welcome',
          predicateJson: { lifecycleStage: { eq: 'new' }, planMrr: { gt: 0 } },
          templateId: null,
          priority: 1,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      agentActionWriter: new AgentActionWriter(prismaMock as never),
    };
    const ctx = makeCtx(services);

    await afCloneTriggerRuleTool.handler(
      {
        ruleId: 'rule-source',
        newName: 'Override Clone',
        predicateOverride: { lifecycleStage: { eq: 'trial' } },
      },
      ctx,
    );

    // The create should have lifecycleStage overridden but planMrr preserved
    expect(txMock.triggerRuleConfig.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          predicateJson: expect.objectContaining({
            lifecycleStage: { eq: 'trial' },
            planMrr: { gt: 0 },
          }),
        }),
      }),
    );
  });

  it('returns not_found when source rule does not exist', async () => {
    const services = makeCloneServices(null);
    const ctx = makeCtx(services);

    const result = await afCloneTriggerRuleTool.handler(
      { ruleId: 'nonexistent', newName: 'Orphan Clone' },
      ctx,
    );

    expect((result as { error: { code: string } }).error.code).toBe('not_found');
  });

  it('sets cloneOfRuleId on the cloned row (source.id)', async () => {
    const txCapture = {
      createArgs: null as unknown,
    };
    const txMock = {
      triggerRuleConfig: {
        aggregate: jest.fn().mockResolvedValue({ _max: { priority: 8 } }),
        create: jest.fn().mockImplementation((args: unknown) => {
          txCapture.createArgs = args;
          return Promise.resolve({
            id: 'rule-clone-id',
            name: 'Clone with lineage',
            kind: 'custom_segment',
            priority: 9,
            enabled: false,
          });
        }),
      },
      agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-lineage' }) },
    };
    const prismaMock = {
      triggerRuleConfig: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'source-rule-id',
          kind: 'welcome',
          name: 'Welcome',
          predicateJson: { lifecycleStage: { eq: 'signed_up' } },
          templateId: null,
          priority: 1,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const services: ChatToolServices = {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: prismaMock as never,
      agentActionWriter: new AgentActionWriter(prismaMock as never),
    };
    const ctx = makeCtx(services);

    await afCloneTriggerRuleTool.handler(
      { ruleId: 'source-rule-id', newName: 'Clone with lineage' },
      ctx,
    );

    // The create call must set cloneOfRuleId to the source rule's id.
    expect((txCapture.createArgs as { data: { cloneOfRuleId: string } })?.data?.cloneOfRuleId).toBe(
      'source-rule-id',
    );
  });

  it('throws if agentActionWriter is not wired', async () => {
    const prismaMock = {
      triggerRuleConfig: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rule-1',
          kind: 'custom_segment',
          name: 'Rule',
          predicateJson: {},
          templateId: null,
          priority: 1,
        }),
      },
      $transaction: jest.fn(),
    };
    const ctx = makeCtx({ prisma: prismaMock as never });

    await expect(
      afCloneTriggerRuleTool.handler({ ruleId: 'rule-1', newName: 'Clone' }, ctx),
    ).rejects.toThrow('agentActionWriter service is required');
  });
});
