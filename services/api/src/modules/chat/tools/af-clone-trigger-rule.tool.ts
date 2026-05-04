/**
 * af_clone_trigger_rule tool
 *
 * Clone any trigger rule (standard or custom) into a new custom_segment row.
 * Optionally apply a top-level field override to the source predicate.
 * The resulting rule is always kind=custom_segment.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['trigger_rules:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { Prisma } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';

export const afCloneTriggerRuleTool = defineTool({
  name: 'af_clone_trigger_rule',
  description:
    'Clone a trigger rule into a new custom_segment rule. ' +
    'Cloning a standard rule produces an editable custom variant. ' +
    'Provide predicateOverride to merge changes into the source predicate (top-level fields; override wins).',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['trigger_rules:write'] as const,
  inputSchema: z.object({
    ruleId: z.string().uuid().describe('UUID of the source TriggerRuleConfig to clone'),
    newName: z.string().min(1).max(120).describe('Name for the new cloned rule'),
    predicateOverride: z
      .unknown()
      .optional()
      .describe(
        'Partial PredicateDsl to merge into the source predicate. Top-level fields override source values.',
      ),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const { ruleId, newName, predicateOverride } = args;

    // Fetch source rule outside transaction.
    const source = await prisma.triggerRuleConfig.findFirst({
      where: { id: ruleId, projectId: ctx.projectId },
      select: {
        id: true,
        kind: true,
        name: true,
        predicateJson: true,
        templateId: true,
        priority: true,
      },
    });

    if (!source) {
      return { error: { code: 'not_found', message: `TriggerRuleConfig not found: ${ruleId}` } };
    }

    // Merge predicate: source base + override (override wins per top-level field).
    const basePredicate =
      source.predicateJson !== null && typeof source.predicateJson === 'object'
        ? (source.predicateJson as Record<string, unknown>)
        : {};
    const overrideObj =
      predicateOverride !== null &&
      predicateOverride !== undefined &&
      typeof predicateOverride === 'object'
        ? (predicateOverride as Record<string, unknown>)
        : {};
    const mergedPredicate: Record<string, unknown> = { ...basePredicate, ...overrideObj };

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_clone_trigger_rule',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) =>
        Promise.resolve({
          sourceRuleId: source.id,
          sourceKind: source.kind,
          sourceName: source.name,
        }),
      mutator: async (tx, _before) => {
        // Assign next priority slot.
        const agg = await tx.triggerRuleConfig.aggregate({
          where: { projectId: ctx.projectId },
          _max: { priority: true },
        });
        const newPriority = (agg._max.priority ?? 0) + 1;

        const row = await tx.triggerRuleConfig.create({
          data: {
            projectId: ctx.projectId,
            kind: 'custom_segment',
            name: newName,
            predicateJson: mergedPredicate as Prisma.InputJsonValue,
            templateId: source.templateId ?? null,
            priority: newPriority,
            enabled: false, // start disabled; founder enables explicitly
            cloneOfRuleId: source.id,
          },
        });

        return {
          ruleId: row.id,
          name: row.name,
          kind: row.kind,
          priority: row.priority,
          enabled: row.enabled,
        };
      },
    });

    return {
      ruleId: result.after.ruleId,
      name: result.after.name,
      enabled: result.after.enabled,
      agentActionId: result.agentActionId,
    };
  },
});
