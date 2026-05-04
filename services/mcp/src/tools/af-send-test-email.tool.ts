/**
 * af_send_test_email tool (MCP transport-layer definition)
 *
 * Schema must stay in parity with:
 *   services/api/src/modules/chat/tools/af-send-test-email.tool.ts
 *
 * The handler is never called directly — the MCP bootstrap uses the
 * loopback HTTP client to dispatch to the API.
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';

export const afSendTestEmailTool = defineTool({
  name: 'af_send_test_email',
  description:
    'Send a test email from the project domain to verify email configuration. ' +
    "Defaults to sending to the founder's own email address.",
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['settings:write'] as const,
  inputSchema: z.object({
    to: z
      .string()
      .email()
      .optional()
      .describe("Recipient email address (defaults to the founder's account email)"),
  }),
  handler: () => {
    return Promise.reject(
      new Error('Loopback: this handler is never called in MCP transport mode'),
    );
  },
});
