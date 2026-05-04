/**
 * Unit tests for af_delete_trigger_rule tool.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { afDeleteTriggerRuleTool } from '../af-delete-trigger-rule.tool.js';
import { AgentActionWriter } from '../../agent-action-writer.service.js';
import type { ChatToolServices } from '../../chat.types.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeCtx(services: Partial<ChatToolServices> = {}): ToolHandlerCtx {
  return {
    projectId: 'proj-1',
    founderId: 'founder-1',
    executorKind: 'in-process',
    idempotencyKey: 'idem-delete',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

function makeDeleteServices(
  ruleRow: Record<string, unknown> | null = {
    id: 'rule-1',
    kind: 'custom_segment',
    name: 'My Custom Rule',
    enabled: true,
  },
): ChatToolServices {
  const deleteMock = jest.fn().mockResolvedValue({ id: 'rule-1' });
  const txMock = {
    triggerRuleConfig: { delete: deleteMock },
    agentAction: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
  };
  const prismaMock = {
    triggerRuleConfig: {
      findFirst: jest.fn().mockResolvedValue(ruleRow),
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

describe('af_delete_trigger_rule metadata', () => {
  it('has correct name and flags', () => {
    expect(afDeleteTriggerRuleTool.name).toBe('af_delete_trigger_rule');
    expect(afDeleteTriggerRuleTool.destructive).toBe(true);
    expect(afDeleteTriggerRuleTool.confirmationRequired).toBe(true);
    expect(afDeleteTriggerRuleTool.idempotencyRequired).toBe(true);
    expect(afDeleteTriggerRuleTool.scopes).toContain('trigger_rules:write');
  });
});

// ── Handler ───────────────────────────────────────────────────────────────────

describe('af_delete_trigger_rule handler', () => {
  it('deletes a custom_segment rule and returns deleted:true + agentActionId', async () => {
    const services = makeDeleteServices();
    const ctx = makeCtx(services);

    const result = await afDeleteTriggerRuleTool.handler({ ruleId: 'rule-1' }, ctx);

    expect((result as { deleted: boolean }).deleted).toBe(true);
    expect((result as { ruleId: string }).ruleId).toBe('rule-1');
    expect((result as { agentActionId: string }).agentActionId).toBeDefined();
  });

  it('refuses to delete a standard rule (welcome) with standard_rule_not_deletable', async () => {
    const services = makeDeleteServices({
      id: 'rule-welcome',
      kind: 'welcome',
      name: 'Welcome',
      enabled: true,
    });
    const ctx = makeCtx(services);

    const result = await afDeleteTriggerRuleTool.handler({ ruleId: 'rule-welcome' }, ctx);

    expect((result as { error: { code: string } }).error.code).toBe('standard_rule_not_deletable');
    // No DB write should have happened
    expect(services.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to delete onboarding_stall rule', async () => {
    const services = makeDeleteServices({
      id: 'rule-onboard',
      kind: 'onboarding_stall',
      name: 'Onboarding Stall',
      enabled: true,
    });
    const ctx = makeCtx(services);

    const result = await afDeleteTriggerRuleTool.handler({ ruleId: 'rule-onboard' }, ctx);
    expect((result as { error: { code: string } }).error.code).toBe('standard_rule_not_deletable');
  });

  it('returns not_found when rule does not exist in project', async () => {
    const services = makeDeleteServices(null);
    const ctx = makeCtx(services);

    const result = await afDeleteTriggerRuleTool.handler({ ruleId: 'nonexistent' }, ctx);

    expect((result as { error: { code: string } }).error.code).toBe('not_found');
  });

  it('throws if agentActionWriter is not wired', async () => {
    const prismaMock = {
      triggerRuleConfig: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rule-1',
          kind: 'custom_segment',
          name: 'My Rule',
          enabled: true,
        }),
      },
      $transaction: jest.fn(),
    };
    const ctx = makeCtx({ prisma: prismaMock as never });

    await expect(afDeleteTriggerRuleTool.handler({ ruleId: 'rule-1' }, ctx)).rejects.toThrow(
      'agentActionWriter service is required',
    );
  });
});
