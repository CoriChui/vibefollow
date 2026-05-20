/**
 * af_generate_event_curl tool
 *
 * Generates a copy-pasteable curl snippet that posts an event to the
 * project's ingestion endpoint. Used by the concierge during the
 * pre_event phase — the founder asks "show me a curl for my first
 * event" and the assistant returns a ready-to-run snippet.
 *
 * Security: we cannot read back full API key plaintext (only `last4`
 * is stored), so the snippet uses a YOUR_API_KEY placeholder and a
 * pointer to /projects/settings where the founder can copy a real
 * key. Returning a real key would defeat the at-rest secrecy model.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

const DEFAULT_API_ORIGIN = 'https://api.vibefollow.com';

export const afGenerateEventCurlTool = defineTool({
  name: 'af_generate_event_curl',
  description:
    'Produce a curl snippet that posts a single event to the ingestion endpoint for the current project. Returns the snippet (with YOUR_API_KEY placeholder), the production endpoint URL, and a hint pointing the founder to the Settings page where they can copy a real key. Use this when the founder is wiring their backend for the first time.',
  destructive: false,
  confirmationRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({
    eventType: z
      .string()
      .min(1)
      .max(80)
      .default('user_signup')
      .describe(
        'Event name to put in the snippet — e.g. "user_signup", "trial_started", "feature_used". Defaults to user_signup if unspecified.',
      ),
    externalUserId: z
      .string()
      .min(1)
      .max(120)
      .default('user-123')
      .describe('Sample external_user_id used in the snippet body.'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { eventType, externalUserId } = args;

    // Has the project ever ingested an event? Lets us tailor copy.
    const hasEvents =
      (await services.prisma.event.count({
        where: { projectId: ctx.projectId },
      })) > 0;

    const apiOrigin = process.env.API_PUBLIC_ORIGIN ?? DEFAULT_API_ORIGIN;
    const endpoint = `${apiOrigin}/v1/events`;
    const occurredAt = new Date().toISOString();

    const curl = [
      `curl -X POST ${endpoint} \\`,
      `  -H "Authorization: Bearer YOUR_API_KEY" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{`,
      `    "external_user_id": "${externalUserId}",`,
      `    "name": "${eventType}",`,
      `    "properties": {},`,
      `    "occurred_at": "${occurredAt}"`,
      `  }'`,
    ].join('\n');

    return {
      curl,
      endpoint,
      eventType,
      hasReceivedEvents: hasEvents,
      apiKeySettingsUrl: '/projects/settings?tab=integrations',
      hint: hasEvents
        ? 'This project has already received events. The snippet is ready to fire as a smoke test from your backend.'
        : 'This project has no events yet. Replace YOUR_API_KEY with a real key (Settings → Integrations) and run the snippet to fire your first event. The concierge banner will flip to the celebration card within seconds.',
    };
  },
});
