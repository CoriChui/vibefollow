/**
 * af_enroll_user_in_sequence tool
 *
 * Enrolls a tracked user in a Sequence. If already_enrolled AND confirmReEnroll=true
 * (with confirmationToken), calls reEnroll to supersede the existing enrollment.
 * Returns { result: 'enrolled' | 'already_enrolled', conflictingSequenceId?, firstSendAt? }.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['sequences:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afEnrollUserInSequenceTool = defineTool({
  name: 'af_enroll_user_in_sequence',
  description:
    'Enroll a tracked user in a Sequence. ' +
    'Pass externalUserId (string) OR trackedUserId (UUID). ' +
    'If already enrolled, returns already_enrolled with conflictingSequenceId. ' +
    'To force re-enroll, pass confirmReEnroll=true with a confirmationToken.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['sequences:write'] as const,
  inputSchema: z.object({
    sequenceId: z.string().uuid().describe('UUID of the Sequence to enroll the user in'),
    externalUserId: z.string().optional().describe('External user ID (from client SaaS)'),
    trackedUserId: z.string().uuid().optional().describe('Internal TrackedUser UUID'),
    confirmReEnroll: z
      .boolean()
      .optional()
      .describe('Set to true to supersede existing enrollment (requires confirmationToken)'),
    confirmationToken: z
      .string()
      .optional()
      .describe('Confirmation token for re-enrollment (required when confirmReEnroll=true)'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma, sequenceEnrollmentService } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');
    if (!sequenceEnrollmentService) throw new Error('sequenceEnrollmentService is required');

    if (!args.externalUserId && !args.trackedUserId) {
      return {
        error: {
          code: 'missing_user_id',
          message: 'Provide either externalUserId or trackedUserId',
        },
      };
    }

    // Resolve trackedUserId
    let trackedUserId = args.trackedUserId;
    if (!trackedUserId && args.externalUserId) {
      const user = await prisma.trackedUser.findFirst({
        where: { projectId: ctx.projectId, externalUserId: args.externalUserId },
        select: { id: true },
      });
      if (!user) {
        return {
          error: {
            code: 'user_not_found',
            message: `No tracked user found with externalUserId=${args.externalUserId}`,
          },
        };
      }
      trackedUserId = user.id;
    }

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    // First attempt enrollment
    const enrollResult = await sequenceEnrollmentService.enroll({
      projectId: ctx.projectId,
      sequenceId: args.sequenceId,
      trackedUserId: trackedUserId!,
    });

    if (enrollResult.result === 'enrolled') {
      // Log the action
      await agentActionWriter.execute({
        surface,
        projectId: ctx.projectId,
        founderId: ctx.founderId,
        toolName: 'af_enroll_user_in_sequence',
        args: { sequenceId: args.sequenceId, trackedUserId },
        idempotencyKey: ctx.idempotencyKey ?? null,
        beforeStateLoader: (_tx) => Promise.resolve(null),
        mutator: (_tx) => Promise.resolve({ result: 'enrolled', trackedUserId }),
      });

      return {
        result: 'enrolled' as const,
        firstSendAt: enrollResult.firstSendAt.toISOString(),
        enrollmentId: enrollResult.enrollmentId,
      };
    }

    // Already enrolled
    if (!args.confirmReEnroll || !args.confirmationToken) {
      return {
        result: 'already_enrolled' as const,
        conflictingSequenceId: enrollResult.conflictingSequenceId,
        message:
          'User is already enrolled in a sequence. Pass confirmReEnroll=true with a confirmationToken to supersede.',
      };
    }

    // Re-enroll (supersede)
    const reEnrollResult = await sequenceEnrollmentService.reEnroll({
      projectId: ctx.projectId,
      sequenceId: args.sequenceId,
      trackedUserId: trackedUserId!,
      confirmationToken: args.confirmationToken,
    });

    if (reEnrollResult.result === 'enrolled') {
      await agentActionWriter.execute({
        surface,
        projectId: ctx.projectId,
        founderId: ctx.founderId,
        toolName: 'af_enroll_user_in_sequence',
        args: { sequenceId: args.sequenceId, trackedUserId, reEnroll: true },
        idempotencyKey: ctx.idempotencyKey ?? null,
        beforeStateLoader: (_tx) => Promise.resolve(null),
        mutator: (_tx) => Promise.resolve({ result: 're_enrolled', trackedUserId }),
      });

      return {
        result: 'enrolled' as const,
        firstSendAt: reEnrollResult.firstSendAt.toISOString(),
        enrollmentId: reEnrollResult.enrollmentId,
        reEnrolled: true,
      };
    }

    return { result: 'already_enrolled' as const };
  },
});
