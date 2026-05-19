/**
 * af_resume_user tool
 *
 * Re-enables a tracked user OR cohort (cohort capped at 200).
 * Sets manuallyDisabled=false on the TrackedUser row(s).
 * Destructive: true | ConfirmationRequired: true | Scopes: ['users:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { Prisma } from '@prisma/client';
import { LifecycleStage as LifecycleStageSchema } from '@ai-revenue-manager/shared';
import type { ChatToolServices } from '../chat.types.js';
import { assertCohortWithinLimit, CohortTooLargeError } from './cohort-estimator.js';

const cohortSchema = z.object({
  lifecycleStage: LifecycleStageSchema.optional().describe('Filter by lifecycle stage'),
  inactiveDays: z.number().int().min(1).optional().describe('Users inactive for at least N days'),
});

export const afResumeUserTool = defineTool({
  name: 'af_resume_user',
  description:
    'Re-enable follow-ups for a tracked user OR a cohort (capped at 200). Sets manuallyDisabled=false. ' +
    'Pass userId for a single user, or cohort filter for a bulk operation.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['users:write'] as const,
  inputSchema: z.discriminatedUnion('mode', [
    z.object({
      mode: z.literal('single'),
      userId: z.string().uuid().describe('UUID of the tracked user to resume'),
    }),
    z.object({
      mode: z.literal('cohort'),
      cohort: cohortSchema.describe('Filter predicate for the cohort'),
    }),
  ]),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { prisma, agentActionWriter } = services;

    if (!prisma) throw new Error('prisma service is required');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');

    if (args.mode === 'single') {
      const { userId } = args;
      const result = await agentActionWriter.execute({
        surface: 'in_app_chat',
        projectId: ctx.projectId,
        founderId: ctx.founderId,
        toolName: 'af_resume_user',
        args: { ...args },
        idempotencyKey: ctx.idempotencyKey ?? null,
        beforeStateLoader: async (tx) => {
          const user = await tx.trackedUser.findFirst({
            where: { id: userId, projectId: ctx.projectId },
            select: { id: true, manuallyDisabled: true },
          });
          return { manuallyDisabled: user?.manuallyDisabled ?? null };
        },
        mutator: async (tx) => {
          const updated = await tx.trackedUser.updateMany({
            where: { id: userId, projectId: ctx.projectId },
            data: { manuallyDisabled: false },
          });
          if (updated.count === 0) {
            throw new Error(`User ${userId} not found in project ${ctx.projectId}`);
          }
          return { manuallyDisabled: false, updatedCount: updated.count };
        },
      });
      return { resumed: 1, agentActionId: result.agentActionId };
    }

    // Cohort mode
    const filter = args.cohort;
    let cohortCount: number;
    try {
      cohortCount = await assertCohortWithinLimit(prisma, ctx.projectId, filter);
    } catch (err) {
      if (err instanceof CohortTooLargeError) {
        return {
          error: 'cohort_too_large',
          count: err.count,
          message: err.message,
        };
      }
      throw err;
    }

    if (cohortCount === 0) {
      return { resumed: 0, message: 'No users matched the cohort filter' };
    }

    const where: Prisma.TrackedUserWhereInput = { projectId: ctx.projectId };
    if (filter.lifecycleStage) where.lifecycleStage = filter.lifecycleStage;
    if (filter.inactiveDays != null) {
      const { DateTime } = await import('luxon');
      where.lastEventAt = { lte: DateTime.utc().minus({ days: filter.inactiveDays }).toJSDate() };
    }

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_resume_user',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve({ estimatedCount: cohortCount }),
      mutator: async (tx) => {
        const updated = await tx.trackedUser.updateMany({
          where,
          data: { manuallyDisabled: false },
        });
        return { resumedCount: updated.count };
      },
    });

    return {
      resumed: result.after.resumedCount,
      agentActionId: result.agentActionId,
    };
  },
});
