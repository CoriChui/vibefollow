/**
 * af_get_brand_profile tool
 *
 * Returns the active BrandProfile row (most-recent capturedVersion) for the
 * project — palette, typography, voice tokens, vibe, image hints, capture
 * source URL. Read-only.
 *
 * Destructive: false · ConfirmationRequired: false · Scopes: ['read:*']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afGetBrandProfileTool = defineTool({
  name: 'af_get_brand_profile',
  description:
    'Get the active brand profile (palette, typography, voiceTokens, vibe, imageHints) for ' +
    'the project. Use for "what is my brand vibe" / "what are my brand colours" / ' +
    '"what tone of voice am I using".',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['read:*'] as const,
  inputSchema: z.object({}),
  handler: async (_args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const prisma = services.prisma;

    const profile = await prisma.brandProfile.findFirst({
      where: { projectId: ctx.projectId },
      orderBy: { capturedVersion: 'desc' },
    });

    if (!profile) return { error: 'brand_profile_not_captured' };

    return {
      brandProfileId: profile.id,
      capturedVersion: profile.capturedVersion,
      vibe: profile.vibe,
      palette: profile.palette,
      typography: profile.typography,
      voiceTokens: profile.voiceTokens,
      imageHints: profile.imageHints,
      capturedFromUrl: profile.capturedFromUrl,
      capturedAt: profile.capturedAt?.toISOString() ?? null,
      triggeredBy: profile.triggeredBy,
      updatedAt: profile.updatedAt.toISOString(),
    };
  },
});
