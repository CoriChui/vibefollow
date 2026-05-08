/**
 * af_preview_add_component tool
 *
 * Preview adding an optional component to a Template. Vibe-allowlisted —
 * the component-patch service rejects forbidden types. Returns
 * before/after HTML + a confirmation token bound to
 * af_apply_component_change.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['templates:read']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import { randomUUID } from 'node:crypto';
import type { ChatToolServices } from '../chat.types.js';
import type { Component, Composition } from '../../templates/components/types.js';
import { canonicalOrderForVibe } from '../../templates/components/registry.js';

const ComponentTypeSchema = z.enum([
  'eyebrow',
  'title',
  'standfirst',
  'hero',
  'pull_quote',
  'ps',
  // Required types + Footer + body variants are intentionally absent: required
  // can't be added (already present), Footer is auto-managed, and body variants
  // swap via af_preview_set_component_slot rather than add.
]);

export const afPreviewAddComponentTool = defineTool({
  name: 'af_preview_add_component',
  description:
    'Preview adding an optional component to a Template (e.g. add a Title or Pull-quote). ' +
    'The component-patch service rejects types forbidden for the templates vibe. Returns ' +
    'before/after HTML + a confirmationToken bound to af_apply_component_change.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['templates:read'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid(),
    type: ComponentTypeSchema,
    /** Optional initial slot data — same shape the component carries. */
    data: z.record(z.unknown()).optional(),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { componentPatch, confirmationStore } = services;
    if (!componentPatch) throw new Error('componentPatch service not wired');

    const result = await componentPatch.preview({
      projectId: ctx.projectId,
      templateId: args.templateId,
      founderId: ctx.founderId,
      mutate: (current) => mutateAddComponent(current, args.type, args.data),
    });

    let confirmationToken: string | null = null;
    let confirmationExpiresAt: string | null = null;
    if (confirmationStore) {
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      try {
        confirmationToken = await confirmationStore.create({
          toolName: 'af_apply_component_change',
          args: {
            operation: 'add',
            templateId: args.templateId,
            spec: { type: args.type, data: args.data },
          },
          founderId: ctx.founderId,
          projectId: ctx.projectId,
          createdAt: new Date(),
          expiresAt,
        });
        confirmationExpiresAt = expiresAt.toISOString();
      } catch {
        // Non-fatal — preview still useful.
      }
    }

    return {
      status: 'preview' as const,
      operation: 'add' as const,
      templateId: args.templateId,
      addedType: args.type,
      beforeHtml: result.beforeHtml,
      afterHtml: result.afterHtml,
      afterText: result.afterText,
      confirmationToken,
      confirmationExpiresAt,
    };
  },
});

function mutateAddComponent(
  current: Composition,
  type: z.infer<typeof ComponentTypeSchema>,
  data: Record<string, unknown> | undefined,
): Composition {
  const newComp = { id: randomUUID(), type, ...(data ?? {}) } as Component;
  const order = canonicalOrderForVibe(current.vibe);
  const idx = order.indexOf(type);
  const result: Component[] = [];
  let inserted = false;
  for (const c of current.components) {
    const cIdx = order.indexOf(c.type);
    if (!inserted && idx !== -1 && cIdx > idx) {
      result.push(newComp);
      inserted = true;
    }
    result.push(c);
  }
  if (!inserted) result.push(newComp);
  return { ...current, components: result };
}
