/**
 * af_list_components tool
 *
 * Returns the current Composition for a Template — every component, its
 * id, type, and a short preview of its current slot text. The agent
 * uses this to find the right `componentId` before calling any of the
 * preview tools (set_slot, set_style, add, remove). Read-only.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['templates:read']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';
import type { Component } from '../../templates/components/types.js';

export const afListComponentsTool = defineTool({
  name: 'af_list_components',
  description:
    'List the components in a Template. Returns id, type, and a short slot preview ' +
    'for each component, plus the templates vibe and head version id. Use this BEFORE ' +
    'calling af_preview_set_component_slot / af_preview_set_component_style / ' +
    'af_preview_add_component / af_preview_remove_component so the agent has a ' +
    'valid componentId.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['templates:read'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid().describe('UUID of the Template to inspect.'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { componentPatch } = services;
    if (!componentPatch) throw new Error('componentPatch service not wired');

    const { composition, headVersionId } = await componentPatch.listComponents({
      projectId: ctx.projectId,
      templateId: args.templateId,
      founderId: ctx.founderId,
    });

    return {
      templateId: args.templateId,
      headVersionId,
      vibe: composition.vibe,
      components: composition.components.map((c) => ({
        componentId: c.id,
        type: c.type,
        slotPreview: slotPreview(c),
        hasStyleOverrides: !!c.styleOverrides,
      })),
    };
  },
});

/**
 * Short, single-line excerpt of a component's slot text — gives the
 * agent enough to disambiguate ("which is the heading?") without
 * dumping full body copy.
 */
function slotPreview(c: Component): string {
  switch (c.type) {
    case 'preheader':
    case 'title':
    case 'standfirst':
    case 'greeting':
    case 'ps':
      return truncate(c.text);
    case 'eyebrow':
      if (c.variant === 'label') return truncate(c.label ?? '');
      if (c.variant === 'logo') return `[logo:${truncate(c.logoUrl ?? '', 40)}]`;
      return truncate(c.brandName ?? '');
    case 'hero':
      return `[image:${truncate(c.imageUrl, 40)}]`;
    case 'body':
    case 'body_with_drop_cap':
      return truncate(c.paragraphs[0] ?? '');
    case 'bullet_list':
      return c.items.map((i) => `• ${truncate(i, 40)}`).join(' ');
    case 'pull_quote':
      return truncate(`"${c.quote}"`);
    case 'cta':
      return `${c.label} → ${truncate(c.url, 40)}`;
    case 'signature':
      return c.role ? `${c.name} (${c.role})` : c.name;
    case 'footer':
      return '[auto-rendered]';
  }
}

function truncate(s: string, max = 80): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}
