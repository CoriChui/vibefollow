/**
 * af_resume_project tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-resume-project.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afResumeProjectTool = defineTool({
  name: 'af_resume_project',
  description:
    'Resume a manually-paused project, setting status back to active. ' +
    'Only works for projects in paused_manual state. ' +
    'Bounce/spam pauses must be resolved via the support flow.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['projects:write'] as const,
  inputSchema: z.object({}),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
