/**
 * af_change_settings tool
 *
 * Update project settings (autopilot, deadline hours, quiet hours, frequency).
 * Delegates to SettingsService.updateForProject().
 * Destructive: true | ConfirmationRequired: true | Scopes: ['settings:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { FrequencyPreset } from '@prisma/client';
import type { ChatToolServices } from '../chat.types.js';
import type { UpdateSettingsDto } from '../../settings/dto/update-settings.dto.js';

export const afChangeSettingsTool = defineTool({
  name: 'af_change_settings',
  description:
    'Update project settings. At least one field must be provided. ' +
    'Supports: autoSendEnabled (autopilot on/off), deadlineHours (1|2|3|4|8|24), ' +
    'quietHoursStart (0–23), quietHoursEnd (0–23), frequencyPreset (conservative|balanced|aggressive), ' +
    'replyTo (email address or null).',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['settings:write'] as const,
  inputSchema: z.object({
    autoSendEnabled: z.boolean().optional().describe('Enable or disable autopilot'),
    deadlineHours: z
      .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(8), z.literal(24)])
      .optional()
      .describe('Draft deadline in hours (1|2|3|4|8|24)'),
    quietHoursStart: z
      .number()
      .int()
      .min(0)
      .max(23)
      .optional()
      .describe('Quiet-hours start (0–23, local project hour)'),
    quietHoursEnd: z
      .number()
      .int()
      .min(0)
      .max(23)
      .optional()
      .describe('Quiet-hours end (0–23, local project hour)'),
    frequencyPreset: z
      .enum(['conservative', 'balanced', 'aggressive'])
      .optional()
      .describe('Email frequency preset'),
    replyTo: z.string().email().nullable().optional().describe('Reply-to email address'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { settings, agentActionWriter, prisma } = services;

    if (!settings) throw new Error('settings service is required');
    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_change_settings',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => settings.getForProject(ctx.projectId),
      mutator: async (_tx, _before) => {
        const dto: UpdateSettingsDto = {
          ...(args.autoSendEnabled !== undefined && { autoSendEnabled: args.autoSendEnabled }),
          ...(args.deadlineHours !== undefined && { deadlineHours: args.deadlineHours }),
          ...(args.quietHoursStart !== undefined && { quietHoursStart: args.quietHoursStart }),
          ...(args.quietHoursEnd !== undefined && { quietHoursEnd: args.quietHoursEnd }),
          ...(args.frequencyPreset !== undefined && {
            frequencyPreset: args.frequencyPreset as FrequencyPreset,
          }),
          ...(args.replyTo !== undefined && args.replyTo !== null && { replyTo: args.replyTo }),
        };
        return settings.updateForProject(ctx.projectId, dto);
      },
    });

    return {
      updated: result.after,
      agentActionId: result.agentActionId,
    };
  },
});
