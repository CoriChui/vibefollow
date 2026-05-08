/**
 * af_send_test_email tool
 *
 * Sends a test email to the founder (or a specified address) so they can
 * preview their actual brand-styled email in their own inbox before any
 * real sends go out. Renders through the project's default Template when
 * one exists; falls back to plain boilerplate otherwise.
 *
 * Delegates to TestEmailService — same code path as the
 * POST /api/projects/:id/settings/test-email HTTP endpoint.
 *
 * Destructive: true | ConfirmationRequired: true | Scopes: ['settings:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afSendTestEmailTool = defineTool({
  name: 'af_send_test_email',
  description:
    'Send a test email from the project domain so the founder can preview ' +
    'their actual brand-styled email in their own inbox. ' +
    "Defaults to the founder's account email when `to` is omitted.",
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
    const { agentActionWriter, prisma, testEmailService } = services;

    if (!agentActionWriter) throw new Error('agentActionWriter service is required');
    if (!prisma) throw new Error('prisma service is required');
    if (!testEmailService) throw new Error('testEmailService is required');

    const result = await agentActionWriter.execute({
      surface: 'in_app_chat',
      projectId: ctx.projectId,
      founderId: ctx.founderId,
      toolName: 'af_send_test_email',
      args: { ...args },
      idempotencyKey: ctx.idempotencyKey ?? null,
      beforeStateLoader: (_tx) => Promise.resolve({ to: args.to ?? null }),
      mutator: async (_tx, _before) => {
        // Fetch the founder's email so the service can default `to` correctly
        // and so we can echo it back in the AgentAction for audit.
        const founder = await prisma.founder.findUnique({
          where: { id: ctx.founderId },
          select: { email: true },
        });
        if (!founder) {
          throw new Error(`Founder ${ctx.founderId} not found`);
        }

        const sendResult = await testEmailService.sendTest({
          projectId: ctx.projectId,
          to: args.to,
          founderEmail: founder.email,
        });

        if (!sendResult.ok) {
          throw new Error(sendResult.error ?? 'test email send failed');
        }

        return {
          ok: true,
          messageId: sendResult.messageId ?? null,
          to: args.to ?? founder.email,
        };
      },
    });

    return {
      ok: true,
      messageId: (result.after as { messageId: string | null }).messageId,
      to: (result.after as { to: string }).to,
      agentActionId: result.agentActionId,
    };
  },
});
