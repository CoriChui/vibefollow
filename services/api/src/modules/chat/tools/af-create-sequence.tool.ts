/**
 * af_create_sequence tool
 *
 * Creates a new Sequence (status='draft') with optional audienceId + steps.
 * Validates that each step's templateId is project-owned and status='active'.
 * Returns { sequenceId, previewSteps[] }.
 * Destructive: true | ConfirmationRequired: true | Scopes: ['sequences:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

const stepSchema = z.object({
  templateId: z.string().uuid().optional().describe('UUID of the template for this step'),
  delayHours: z.number().min(0).describe('Hours to wait before sending this step'),
  variantKey: z.string().optional().describe('A/B variant key (default: A)'),
});

export const afCreateSequenceTool = defineTool({
  name: 'af_create_sequence',
  description:
    'Create a new email Sequence (status=draft). Provide name, optional audienceId, and steps. ' +
    'Each step templateId must be project-owned with status=active. ' +
    'Returns sequenceId + previewSteps.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['sequences:write'] as const,
  inputSchema: z.object({
    name: z.string().min(1).max(120).describe('Human-readable label for the sequence'),
    audienceId: z.string().uuid().optional().describe('UUID of the Audience to target (optional)'),
    steps: z.array(stepSchema).min(1).describe('Ordered list of sequence steps'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, sequencesService } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!sequencesService) throw new Error('sequencesService is required');

    const surface = ctx.executorKind === 'mcp' ? ('mcp_stdio' as const) : ('in_app_chat' as const);

    const result = await agentActionWriter.execute({
      surface,
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_create_sequence',
      args: { name: args.name, audienceId: args.audienceId, steps: args.steps },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve(null),
      mutator: async (_tx) => {
        const seq = await sequencesService.create({
          projectId: ctx.projectId,
          founderId: ctx.founderId,
          name: args.name,
          audienceId: args.audienceId,
          steps: args.steps.map((s) => ({
            templateId: s.templateId,
            delayHours: s.delayHours,
            variantKey: s.variantKey,
          })),
        });

        return {
          sequenceId: seq.id,
          name: seq.name,
          status: seq.status,
          previewSteps: seq.steps.map((step) => ({
            position: step.position,
            templateId: step.templateId,
            delayHours: step.delayHours,
            variantKey: step.variantKey,
          })),
        };
      },
    });

    return {
      sequenceId: result.after.sequenceId,
      name: result.after.name,
      status: result.after.status,
      previewSteps: result.after.previewSteps,
      agentActionId: result.agentActionId,
    };
  },
});
