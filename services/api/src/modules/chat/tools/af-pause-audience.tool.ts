/**
 * af_pause_audience tool
 *
 * Bulk-disables all TrackedUsers in an Audience by setting manuallyDisabled=true.
 * Uses LIVE count (BR-3), not cachedCount. Capped at 1000 users.
 * Returns beforeState={count, sample[10]}, afterState={pausedCount}.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['audiences:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { compilePredicate } from '../../trigger-rules/dsl/compile-predicate.js';
import type { ChatToolServices } from '../chat.types.js';
import type { Prisma } from '@prisma/client';

const COHORT_TOO_LARGE_LIMIT = 1_000;

export const afPauseAudienceTool = defineTool({
  name: 'af_pause_audience',
  description:
    'Pause all users in a saved Audience by setting manuallyDisabled=true. ' +
    'Uses live count (BR-3). Blocked if cohort > 1000. ' +
    'Returns beforeState={count, sample} and afterState={pausedCount}.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['audiences:write'] as const,
  inputSchema: z.object({
    audienceId: z.string().uuid().describe('UUID of the audience to pause'),
    resumeAt: z
      .string()
      .datetime()
      .optional()
      .describe('ISO 8601 datetime when to auto-resume (optional, informational only)'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma, audiencesService } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');
    if (!audiencesService) throw new Error('audiencesService is required');

    // BR-3: use LIVE count, not cachedCount
    const liveCount = await audiencesService.liveCount(ctx.projectId, args.audienceId);

    if (liveCount > COHORT_TOO_LARGE_LIMIT) {
      return {
        error: {
          code: 'cohort_too_large',
          message: `Audience has ${liveCount} live users which exceeds the ${COHORT_TOO_LARGE_LIMIT} limit for bulk pause.`,
          count: liveCount,
          limit: COHORT_TOO_LARGE_LIMIT,
        },
      };
    }

    // Fetch audience to build the where clause
    const audience = await prisma.audience.findUniqueOrThrow({
      where: { id: args.audienceId },
    });

    const compiled = compilePredicate(audience.predicateJson);
    const audienceAnds = (compiled.where.AND as Prisma.TrackedUserWhereInput[]) ?? [];

    const audienceWhere: Prisma.TrackedUserWhereInput = {
      projectId: ctx.projectId,
      AND: audienceAnds,
    };

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_pause_audience',
      args: { audienceId: args.audienceId, resumeAt: args.resumeAt },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: async (tx) => {
        const sample = await tx.trackedUser.findMany({
          where: audienceWhere,
          select: { id: true, email: true },
          take: 10,
          orderBy: { createdAt: 'asc' },
        });
        return {
          count: liveCount,
          sample: sample.map((u) => ({ id: u.id, email: u.email })),
        };
      },
      mutator: async (tx) => {
        const updated = await tx.trackedUser.updateMany({
          where: audienceWhere,
          data: { manuallyDisabled: true },
        });
        return { pausedCount: updated.count };
      },
    });

    return {
      beforeState: result.before,
      afterState: result.after,
      agentActionId: result.agentActionId,
      ...(args.resumeAt != null ? { resumeAt: args.resumeAt } : {}),
    };
  },
});
