/**
 * af_save_audience tool
 *
 * Creates a new Audience from a PredicateDsl JSON. Validates + compiles the DSL,
 * runs a live count guard (cohort_too_large at >5000), then persists the row.
 * Returns audienceId + cachedCount.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['audiences:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { Prisma } from '@prisma/client';
import { compilePredicate, NeedsIndexWarning } from '../../trigger-rules/dsl/compile-predicate.js';
import type { ChatToolServices } from '../chat.types.js';

const COHORT_TOO_LARGE_LIMIT = 5_000;

export const afSaveAudienceTool = defineTool({
  name: 'af_save_audience',
  description:
    'Create a new saved Audience from a PredicateDsl JSON. ' +
    'Returns audienceId + cachedCount. Blocked if cohort > 5000. ' +
    'NEVER pass raw SQL — use the DSL only.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['audiences:write'] as const,
  inputSchema: z.object({
    name: z.string().min(1).max(120).describe('Human-readable label for the audience'),
    predicateJson: z.unknown().describe('PredicateDsl object (lifecycleStage, planInterval, etc.)'),
    projectId: z.string().uuid().describe('UUID of the project this audience belongs to'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma, audiencesService } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');
    if (!audiencesService) throw new Error('audiencesService is required');

    // Validate DSL + check for indexed fields
    let compiled;
    try {
      compiled = compilePredicate(args.predicateJson);
    } catch (err) {
      if (err instanceof NeedsIndexWarning) {
        return { error: { code: 'needs_index_warning', message: err.message } };
      }
      return { error: { code: 'predicate_invalid', message: String(err) } };
    }

    // Live count guard BEFORE persisting (BR-3 — live count, not cached)
    const liveCount = await prisma.trackedUser.count({
      where: {
        projectId: args.projectId,
        AND: compiled.where.AND as Record<string, unknown>[],
      },
    });

    if (liveCount > COHORT_TOO_LARGE_LIMIT) {
      return {
        error: {
          code: 'cohort_too_large',
          message: `Audience would match ${liveCount} users which exceeds the ${COHORT_TOO_LARGE_LIMIT} limit. Narrow the predicate.`,
          count: liveCount,
          limit: COHORT_TOO_LARGE_LIMIT,
        },
      };
    }

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: args.projectId,
      founderId: ctx.founderId,
      toolName: 'af_save_audience',
      args: { name: args.name, predicateJson: args.predicateJson, projectId: args.projectId },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve(null),
      mutator: async (tx) => {
        const audience = await tx.audience.create({
          data: {
            projectId: args.projectId,
            name: args.name,
            predicateJson: args.predicateJson as Prisma.InputJsonValue,
            cachedCount: liveCount,
            cachedAt: new Date(),
          },
        });
        return { audienceId: audience.id, cachedCount: liveCount };
      },
    });

    return {
      audienceId: result.after.audienceId,
      cachedCount: result.after.cachedCount,
      agentActionId: result.agentActionId,
    };
  },
});
