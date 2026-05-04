/**
 * af_toggle_trigger_rule tool
 *
 * Enable or disable a trigger rule (both standard and custom_segment kinds).
 * Logs before+after state via AgentActionWriter.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['trigger_rules:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afToggleTriggerRuleTool = defineTool({
  name: 'af_toggle_trigger_rule',
  description:
    'Enable or disable a trigger rule. Works for both standard and custom_segment kinds. ' +
    'Use this to pause a rule without deleting it.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['trigger_rules:write'] as const,
  inputSchema: z.object({
    ruleId: z.string().uuid().describe('UUID of the TriggerRuleConfig row to toggle'),
    enabled: z.boolean().describe('true to enable the rule, false to disable it'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { ruleId, enabled } = args;
    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_toggle_trigger_rule',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const row = await tx.triggerRuleConfig.findFirst({
          where: { id: ruleId, projectId: ctx.projectId },
          select: { id: true, kind: true, name: true, enabled: true },
        });
        if (!row) throw new Error(`TriggerRuleConfig not found: ${ruleId}`);
        return { id: row.id, kind: row.kind, name: row.name, enabled: row.enabled };
      },
      mutator: async (tx, _before) => {
        const updated = await tx.triggerRuleConfig.update({
          where: { id: ruleId },
          data: { enabled },
          select: { id: true, kind: true, name: true, enabled: true },
        });
        return {
          id: updated.id,
          kind: updated.kind,
          name: updated.name,
          enabled: updated.enabled,
        };
      },
    });

    return {
      ruleId,
      enabled: result.after.enabled,
      agentActionId: result.agentActionId,
    };
  },
});
