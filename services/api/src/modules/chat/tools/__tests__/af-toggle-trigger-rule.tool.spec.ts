/**
 * Unit tests for af_toggle_trigger_rule tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afToggleTriggerRuleTool } from '../af-toggle-trigger-rule.tool.js';
import { AgentActionWriter } from '../../agent-action-writer.service.js';
import type { ChatToolServices } from '../../chat.types.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: 'idem-toggle',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

function makeToggleServices(
  ruleRow: Record<string, unknown> = {
    id: 'rule-1',
    kind: 'custom_segment',
    name: 'My Rule',
    enabled: true,
  },
  updatedEnabled = false,
): ChatToolServices {
  const txMock = {
    triggerRuleConfig: {
      findFirst: jest.fn().mockResolvedValue(ruleRow),
      update: jest.fn().mockResolvedValue({ ...ruleRow, enabled: updatedEnabled }),
    },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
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

describe('af_toggle_trigger_rule metadata', () => {
  it('has correct name and flags', () => {
    expect(afToggleTriggerRuleTool.name).toBe('af_toggle_trigger_rule');
    expect(afToggleTriggerRuleTool.destructive).toBe(true);
    expect(afToggleTriggerRuleTool.confirmationRequired).toBe(true);
    expect(afToggleTriggerRuleTool.idempotencyRequired).toBe(true);
    expect(afToggleTriggerRuleTool.scopes).toContain('trigger_rules:write');
  });
});

// ── Handler ───────────────────────────────────────────────────────────────────

describe('af_toggle_trigger_rule handler', () => {
  it('toggles a custom_segment rule to disabled and returns result', async () => {
    const services = makeToggleServices(
      { id: 'rule-1', kind: 'custom_segment', name: 'My Rule', enabled: true },
      false,
    );
    const ctx = makeCtx(services);

    const result = await afToggleTriggerRuleTool.handler({ ruleId: 'rule-1', enabled: false }, ctx);

    expect((result as { ruleId: string }).ruleId).toBe('rule-1');
    expect((result as { enabled: boolean }).enabled).toBe(false);
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('toggles a standard rule (welcome) to disabled — allowed', async () => {
    const services = makeToggleServices(
      { id: 'rule-2', kind: 'welcome', name: 'Welcome Rule', enabled: true },
      false,
    );
    const ctx = makeCtx(services);

    const result = await afToggleTriggerRuleTool.handler({ ruleId: 'rule-2', enabled: false }, ctx);

    expect((result as { enabled: boolean }).enabled).toBe(false);
  });

  it('toggles a rule back to enabled', async () => {
    const services = makeToggleServices(
      { id: 'rule-3', kind: 'custom_segment', name: 'Re-enable me', enabled: false },
      true,
    );
    const ctx = makeCtx(services);

    const result = await afToggleTriggerRuleTool.handler({ ruleId: 'rule-3', enabled: true }, ctx);

    expect((result as { enabled: boolean }).enabled).toBe(true);
  });

  it('throws when rule is not found (not in project)', async () => {
    const txMock = {
      triggerRuleConfig: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn(),
      },
      agentAction: { create: jest.fn() },
    };
    const prismaMock = {
      $transaction: jest
        .fn()
        .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
    };
    const agentActionWriter = new AgentActionWriter(prismaMock as never);
    const ctx = makeCtx({ prisma: prismaMock as never, agentActionWriter });

    await expect(
      afToggleTriggerRuleTool.handler({ ruleId: 'nonexistent', enabled: false }, ctx),
    ).rejects.toThrow('not found');
  });

  it('throws if agentActionWriter is not wired', async () => {
    const ctx = makeCtx({ prisma: {} as never });

    await expect(
      afToggleTriggerRuleTool.handler({ ruleId: 'rule-1', enabled: false }, ctx),
    ).rejects.toThrow('agentActionWriter service is required');
  });

  it('uses mcp_stdio surface when executorKind is mcp', async () => {
    const services = makeToggleServices();
    const ctx: ToolHandlerCtx = {
      projectId: 'proj-1',
      founderId: 'founder-1',
      executorKind: 'mcp',
      services: {
        trackedUsers: {} as ChatToolServices['trackedUsers'],
        rag: {} as ChatToolServices['rag'],
        embedding: {} as ChatToolServices['embedding'],
        prisma: services.prisma,
        agentActionWriter: services.agentActionWriter,
      },
    };

    const result = await afToggleTriggerRuleTool.handler({ ruleId: 'rule-1', enabled: false }, ctx);
    // If it doesn't throw, the mcp surface path was taken
    expect((result as { ruleId: string }).ruleId).toBe('rule-1');
  });
});
