/**
 * af_compose_trigger_rule tool
 *
 * Compose a custom trigger rule from a structured DSL predicate. Returns audience
 * size and a confirmation banner. Apply writes a TriggerRuleConfig row with
 * kind=custom_segment.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['trigger_rules:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { Prisma } from '@prisma/client';
import { compilePredicate, NeedsIndexWarning } from '../../trigger-rules/dsl/compile-predicate.js';
import type { ChatToolServices } from '../chat.types.js';

export const afComposeTriggerRuleTool = defineTool({
  name: 'af_compose_trigger_rule',
  description:
    'Compose a custom trigger rule from a structured DSL predicate. ' +
    'Returns audience size and a confirmation banner. ' +
    'Apply writes a TriggerRuleConfig row with kind=custom_segment. ' +
    'NEVER pass raw SQL — use the DSL only.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['trigger_rules:write'] as const,
  inputSchema: z.object({
    name: z.string().min(1).max(120).describe('Human-readable label for the rule'),
    predicateDsl: z.unknown().describe('PredicateDsl object (lifecycleStage, planInterval, etc.)'),
    templateId: z.string().uuid().optional().describe('UUID of template to use for this rule'),
    priority: z.number().int().positive().optional().describe('Execution priority (lower = first)'),
    naturalLanguagePrompt: z
      .string()
      .max(500)
      .optional()
      .describe('Original NL prompt for audit purposes'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { dryRunCount: dryRunSvc, agentActionWriter, prisma } = services;

    if (!dryRunSvc) throw new Error('dryRunCount service is required');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    // Coerce a JSON-string predicate into an object — the model commonly
    // stringifies the DSL because the description says "object" but the
    // schema accepts `z.unknown()`. Accepting either shape spares the
    // founder a round-trip retry. Parse failures fall through to the
    // existing `predicate_invalid` error from compilePredicate.
    let predicate: unknown = args.predicateDsl;
    if (typeof predicate === 'string') {
      try {
        predicate = JSON.parse(predicate);
      } catch {
        return {
          error: {
            code: 'predicate_invalid',
            message: 'predicateDsl must be a JSON object or a JSON-encoded string',
          },
        };
      }
    }

    // 1. Validate DSL and check for indexed fields.
    let compiled;
    try {
      compiled = compilePredicate(predicate);
    } catch (err) {
      if (err instanceof NeedsIndexWarning) {
        return { error: { code: 'needs_index_warning', message: err.message } };
      }
      throw err;
    }

    // 2. Dry-run count preview (audience size).
    const preview = await dryRunSvc.dryRunCount(ctx.projectId, predicate);

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    // 3. AgentActionWriter wraps the mutator.
    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_compose_trigger_rule',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve(null),
      mutator: async (tx, _before) => {
        // Compute next priority if not provided.
        let priority = args.priority;
        if (priority === undefined) {
          const agg = await tx.triggerRuleConfig.aggregate({
            where: { projectId: ctx.projectId },
            _max: { priority: true },
          });
          priority = (agg._max.priority ?? 0) + 1;
        }

        const row = await tx.triggerRuleConfig.create({
          data: {
            projectId: ctx.projectId,
            kind: 'custom_segment',
            name: args.name,
            predicateJson: predicate as Prisma.InputJsonValue,
            templateId: args.templateId ?? null,
            priority,
            enabled: true,
            audienceSize: preview.audienceSize >= 0 ? preview.audienceSize : null,
            lastDryRunAt: new Date(),
            lastDryRunCount: preview.audienceSize >= 0 ? preview.audienceSize : null,
          },
        });

        return {
          ruleId: row.id,
          name: row.name,
          audienceSize: preview.audienceSize,
          more: preview.more,
          indexedFields: compiled.indexedFields,
          warnings: compiled.warnings,
        };
      },
    });

    return {
      ruleId: result.after.ruleId,
      name: result.after.name,
      audienceSize: result.after.audienceSize,
      more: result.after.more,
      indexedFields: result.after.indexedFields,
      warnings: result.after.warnings,
      agentActionId: result.agentActionId,
    };
  },
});
