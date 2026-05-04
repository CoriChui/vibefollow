/**
 * af_propose_template_patch tool
 *
 * Preview a proposed template refinement patch (token-only or slot-fill).
 * Returns side-by-side before/after HTML. Non-destructive — no DB write.
 * Destructive: false | ConfirmationRequired: false | Scopes: ['templates:read']
 */

import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';

export const afProposeTemplatePatchTool = defineTool({
  name: 'af_propose_template_patch',
  description:
    'Preview a proposed template refinement patch (token-only or slot-fill). ' +
    'Returns side-by-side before/after HTML. NEVER returns HTML/MJML/CSS in any field ' +
    'except beforeHtml/afterHtml. Repeat-callable, no DB write.',
  destructive: false,
  confirmationRequired: false,
  scopes: ['templates:read'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid().describe('UUID of the template to preview'),
    phrase: z
      .string()
      .min(1)
      .max(500)
      .describe('Natural-language vibe phrase, e.g. "warmer", "shorter copy"'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { templatePatch } = services;

    if (!templatePatch) throw new Error('templatePatch service not wired');

    const { templateId, phrase } = args;

    // BR-1: Reject HTML/JS injection in phrase field
    if (/<script|<iframe|<style|\bon\w+\s*=/i.test(phrase)) {
      throw new BadRequestException({ code: 'html_in_output', field: 'phrase' });
    }

    const result = await templatePatch.propose({
      projectId: ctx.projectId,
      templateId,
      phrase,
      founderId: ctx.founderId,
    });

    if ('status' in result) {
      // needs_clarification — pass through
      return {
        status: 'needs_clarification' as const,
        reason: result.reason,
        phrase: result.phrase,
        templateId,
      };
    }

    return {
      status: 'preview' as const,
      templateId,
      beforeHtml: result.beforeHtml,
      afterHtml: result.afterHtml,
      afterText: result.afterText,
      patchKind: result.proposedPatch.kind,
      slotFillUsed: result.slotFillUsed,
      affectedTemplateCount: result.affectedTemplateCount,
      phrase: result.proposedPatch.rationale,
    };
  },
});
