/**
 * af_preview_remove_component tool
 *
 * Preview removing an optional component from a Template. Required
 * components + body variants are refused by the component-patch
 * service. Returns before/after HTML + a confirmation token bound to
 * af_apply_component_change.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['templates:read']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';
import type { Composition } from '../../templates/components/types.js';

export const afPreviewRemoveComponentTool = defineTool({
  name: 'af_preview_remove_component',
  description:
    'Preview removing EXACTLY ONE optional component from a Template, identified by ' +
    'componentId. Adjacent components MUST NOT be removed — call this tool once per ' +
    'componentId if the founder asks to remove several. The component-patch service ' +
    'refuses required components and body variants. Returns before/after HTML + a ' +
    'confirmationToken bound to af_apply_component_change.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['templates:read'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid(),
    componentId: z
      .string()
      .describe(
        'UUID of the SINGLE component to remove — get from af_list_components. This is a ' +
          'hard boundary: only the component with this exact id will be removed. To remove ' +
          'two components, call this tool twice with two different componentIds.',
      ),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { componentPatch, confirmationStore } = services;
    if (!componentPatch) throw new Error('componentPatch service not wired');

    const result = await componentPatch.preview({
      projectId: ctx.projectId,
      templateId: args.templateId,
      founderId: ctx.founderId,
      mutate: (current) => mutateRemove(current, args.componentId),
    });

    let confirmationToken: string | null = null;
    let confirmationExpiresAt: string | null = null;
    if (confirmationStore) {
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      try {
        confirmationToken = await confirmationStore.create({
          toolName: 'af_apply_component_change',
          args: {
            operation: 'remove',
            templateId: args.templateId,
            componentId: args.componentId,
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
      operation: 'remove' as const,
      templateId: args.templateId,
      componentId: args.componentId,
      beforeHtml: result.beforeHtml,
      afterHtml: result.afterHtml,
      afterText: result.afterText,
      confirmationToken,
      confirmationExpiresAt,
    };
  },
});

function mutateRemove(current: Composition, componentId: string): Composition {
  return {
    ...current,
    components: current.components.filter((c) => c.id !== componentId),
  };
}
