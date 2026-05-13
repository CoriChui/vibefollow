/**
 * af_get_settings tool
 *
 * Returns the Setting row for the active project — cadence, quiet hours,
 * sender prefix, reply-to, auto-send flag, draft-generation strategy.
 * Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afGetSettingsTool = defineTool({
  name: 'af_get_settings',
  description:
    'Get the active project settings: deadline hours, quiet-hours window, from-address ' +
    'local-part, reply-to, autopilot on/off, draft generation strategy, frequency preset. ' +
    'Use for "what are my quiet hours" / "is autopilot on" / "what is the sender prefix".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const setting = await prisma.setting.findUnique({
      where: { projectId: ctx.projectId },
    });
    if (!setting) {
      return { error: 'settings_not_found' };
    }

    return {
      deadlineHours: setting.deadlineHours,
      quietHoursStart: setting.quietHoursStart,
      quietHoursEnd: setting.quietHoursEnd,
      fromLocalPart: setting.fromLocalPart,
      replyTo: setting.replyTo,
      autoSendEnabled: setting.autoSendEnabled,
      frequencyPreset: setting.frequencyPreset,
      draftGenerationStrategy: setting.draftGenerationStrategy,
      hasAvatar: setting.avatarData !== null,
      updatedAt: setting.updatedAt.toISOString(),
    };
  },
});
