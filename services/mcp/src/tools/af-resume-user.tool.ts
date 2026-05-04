/**
 * af_resume_user tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-resume-user.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

const cohortSchema = z.object({
  lifecycleStage: z.string().optional(),
  inactiveDays: z.number().int().min(1).optional(),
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
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
