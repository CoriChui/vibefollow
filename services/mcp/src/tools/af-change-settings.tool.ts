/**
 * af_change_settings tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-change-settings.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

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
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
