/**
 * af_delete_trigger_rule tool
 *
 * Delete a custom_segment trigger rule. Refuses to delete standard rule kinds —
 * those can only be disabled via af_toggle_trigger_rule.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['trigger_rules:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afDeleteTriggerRuleTool = defineTool({
  name: 'af_delete_trigger_rule',
  description:
    'Delete a custom_segment trigger rule. ' +
    'Standard rule kinds (welcome, onboarding_stall, etc.) cannot be deleted — use ' +
    'af_toggle_trigger_rule to disable them instead.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['trigger_rules:write'] as const,
  inputSchema: z.object({
    ruleId: z.string().uuid().describe('UUID of the TriggerRuleConfig row to delete'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { ruleId } = args;

    // Fetch the row (outside transaction) to check kind before we log any action.
    const row = await prisma.triggerRuleConfig.findFirst({
      where: { id: ruleId, projectId: ctx.projectId },
      select: { id: true, kind: true, name: true, enabled: true },
    });

    if (!row) {
      return { error: { code: 'not_found', message: `TriggerRuleConfig not found: ${ruleId}` } };
    }

    // Business rule BR-1: standard rule kinds cannot be deleted.
    if (row.kind !== 'custom_segment') {
      return {
        error: {
          code: 'standard_rule_not_deletable',
          message: `Standard rule kinds cannot be deleted, only disabled. Use af_toggle_trigger_rule to disable kind="${row.kind as string}".`,
        },
      };
    }

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_delete_trigger_rule',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) =>
        Promise.resolve({
          id: row.id,
          kind: row.kind,
          name: row.name,
          enabled: row.enabled,
        }),
      mutator: async (tx, _before) => {
        await tx.triggerRuleConfig.delete({ where: { id: ruleId } });
        return { deleted: true, ruleId };
      },
    });

    return {
      deleted: true,
      ruleId,
      agentActionId: result.agentActionId,
    };
  },
});
