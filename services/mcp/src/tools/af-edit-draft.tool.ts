/**
 * af_edit_draft tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-edit-draft.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afEditDraftTool = defineTool({
  name: 'af_edit_draft',
  description:
    'Edit the subject, body HTML, body text, or CTA of a pending or approved draft. ' +
    'At least one field must be provided. Transition: pending|approved → edited.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['drafts:write'] as const,
  inputSchema: z.object({
    draftId: z.string().uuid().describe('UUID of the draft to edit'),
    subject: z.string().optional().describe('New email subject line'),
    bodyHtml: z.string().optional().describe('New HTML body'),
    bodyText: z.string().optional().describe('New plain-text body'),
    ctaText: z.string().optional().describe('New CTA button text'),
    ctaUrl: z.string().optional().describe('New CTA button URL'),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
