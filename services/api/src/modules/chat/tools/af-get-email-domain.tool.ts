/**
 * af_get_email_domain tool
 *
 * Returns the project's Domain row — name, DKIM verification status, return-
 * path host / value, transient send flag, recommended DMARC TXT. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afGetEmailDomainTool = defineTool({
  name: 'af_get_email_domain',
  description:
    'Get the email domain configured for the project: domain name, dkimVerified flag, ' +
    'DKIM host + text-value, return-path host + CNAME value, transientSendActive flag, ' +
    'overall status (pending_dns / verified / failed). Use for "is my DKIM verified" / ' +
    '"why are my drafts deferred" / "what DNS records do I need".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const domain = await prisma.domain.findUnique({
      where: { projectId: ctx.projectId },
    });

    if (!domain) {
      return { error: 'no_domain_registered' };
    }

    return {
      domainId: domain.id,
      name: domain.name,
      dkimVerified: domain.dkimVerified,
      dkimVerifiedAt: domain.dkimVerifiedAt?.toISOString() ?? null,
      transientSendActive: domain.transientSendActive,
      status: domain.status,
      dkimHost: domain.dkimHost,
      dkimTextValue: domain.dkimTextValue,
      returnPathCnameValue: domain.returnPathCnameValue,
      createdAt: domain.createdAt.toISOString(),
      updatedAt: domain.updatedAt.toISOString(),
    };
  },
});
