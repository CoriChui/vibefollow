/**
 * af_send_test_email tool
 *
 * Sends a test email to the founder (or a specified address) to verify domain configuration.
 * The tool delegates to the email-sending infrastructure via prisma + EMAIL_SENDER port,
 * mirroring the logic in TestEmailController.
 *
 * NOTE: Full wiring requires the EMAIL_SENDER token and UnsubscribeTokenService to be
 * available in the ChatToolServices container. In the current MVP wire-up, this tool
 * throws 'not_implemented' until those services are injected. This is intentional
 * per the feature design (integration layer only, not new business logic).
 *
 * Destructive: true | ConfirmationRequired: true | Scopes: ['settings:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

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
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { agentActionWriter, prisma } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');

    // Stub: test email send requires EMAIL_SENDER token + UnsubscribeTokenService
    // which are not yet wired into ChatToolServices. Document the gap for the
    // integration task that wires EmailSendingModule into ChatModule.
    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_send_test_email',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve({ to: args.to ?? null }),
      mutator: (_tx, _before) => {
        return Promise.reject(
          new Error(
            'not_implemented: af_send_test_email requires EmailSendingModule services ' +
              '(EMAIL_SENDER token + UnsubscribeTokenService) to be injected into ChatToolServices. ' +
              'Wire EmailSendingModule into ChatModule and add these services to complete the implementation.',
          ),
        );
      },
    });

    return { ok: true, agentActionId: result.agentActionId };
  },
});
