/**
 * af_list_trigger_rules tool
 *
 * Returns the project's 8 standard trigger-rule configs (plus any
 * custom_segment rows) with current enabled state, priority, predicate
 * preview, attached template / audience, and last dry-run audience-size
 * snapshot. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afListTriggerRulesTool = defineTool({
  name: 'af_list_trigger_rules',
  description:
    'List trigger rules for the active project. Returns kind, name, enabled, priority, ' +
    'predicate (JSON), audienceId (if scoped), templateId (if pinned), lastDryRunAt + ' +
    'lastDryRunCount (how many users last matched). Use for "which rules are off / matching ' +
    'nobody / silently broken".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    enabled: z
      .boolean()
      .optional()
      .describe('When set, restrict to only enabled (true) or only disabled (false) rules.'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const rules = await prisma.triggerRuleConfig.findMany({
      where: {
        projectId: ctx.projectId,
        ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
      },
      orderBy: { priority: 'asc' },
    });

    return {
      total: rules.length,
      rules: rules.map((r) => ({
        ruleId: r.id,
        kind: r.kind,
        name: r.name || null,
        enabled: r.enabled,
        priority: r.priority,
        predicate: r.predicateJson,
        audienceId: r.audienceId ?? null,
        templateId: r.templateId ?? null,
        lastDryRunAt: r.lastDryRunAt?.toISOString() ?? null,
        lastDryRunCount: r.lastDryRunCount ?? null,
        updatedAt: r.updatedAt.toISOString(),
      })),
    };
  },
});
