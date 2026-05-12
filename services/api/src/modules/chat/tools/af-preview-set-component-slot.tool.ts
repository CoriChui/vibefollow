/**
 * af_preview_set_component_slot tool
 *
 * Preview replacing slot text on a specific component. Returns
 * before/after HTML and a pre-bound confirmation token for
 * af_apply_component_change. Non-destructive — no DB write.
 *
 * The "patch" object MUST carry a `type` field matching the target
 * component's type — e.g. `{ type: "greeting", text: "Hola amigo," }`.
 * The component-patch service rejects type mismatches.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['templates:read']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';
import type { Component, Composition } from '../../templates/components/types.js';

const SlotPatchSchema = z.object({
  type: z.enum([
    'preheader',
    'eyebrow',
    'title',
    'standfirst',
    'hero',
    'greeting',
    'body',
    'body_with_drop_cap',
    'bullet_list',
    'pull_quote',
    'cta',
    'signature',
    'ps',
    'footer',
  ]),
  // Free-form additional fields per component type. Validated downstream
  // when the component-patch service merges and re-runs validateComposition.
  text: z.string().optional(),
  paragraphs: z.array(z.string()).optional(),
  items: z.array(z.string()).optional(),
  intro: z.string().optional(),
  quote: z.string().optional(),
  attribution: z.string().optional(),
  variant: z.string().optional(),
  label: z.string().optional(),
  url: z.string().optional(),
  secondaryLink: z.object({ label: z.string(), url: z.string() }).nullable().optional(),
  imageUrl: z.string().optional(),
  alt: z.string().optional(),
  linkUrl: z.string().optional(),
  logoUrl: z.string().optional(),
  logoAlt: z.string().optional(),
  brandName: z.string().optional(),
  name: z.string().optional(),
  role: z.string().optional(),
  photoUrl: z.string().optional(),
});

export const afPreviewSetComponentSlotTool = defineTool({
  name: 'af_preview_set_component_slot',
  description:
    'Preview replacing slot text on EXACTLY ONE component, identified by componentId ' +
    '(e.g. greeting text, body paragraphs, CTA label). Adjacent components MUST NOT be ' +
    'modified — if the founders intent spans more than one component, call this tool once ' +
    'per componentId. Returns before/after HTML and a confirmationToken bound to ' +
    'af_apply_component_change. Patch.type MUST match the target components type.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['templates:read'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid(),
    componentId: z
      .string()
      .describe(
        'UUID of the SINGLE component to patch — get from af_list_components. This is a ' +
          'hard boundary: only the component with this exact id will be touched. To change ' +
          'two components, call this tool twice with two different componentIds.',
      ),
    patch: SlotPatchSchema,
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { componentPatch, confirmationStore } = services;
    if (!componentPatch) throw new Error('componentPatch service not wired');

    const result = await componentPatch.preview({
      projectId: ctx.projectId,
      templateId: args.templateId,
      founderId: ctx.founderId,
      mutate: (current) => mutateSetSlot(current, args.componentId, args.patch),
    });

    let confirmationToken: string | null = null;
    let confirmationExpiresAt: string | null = null;
    if (confirmationStore) {
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      try {
        confirmationToken = await confirmationStore.create({
          toolName: 'af_apply_component_change',
          args: {
            operation: 'set_slot',
            templateId: args.templateId,
            componentId: args.componentId,
            patch: args.patch,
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
      operation: 'set_slot' as const,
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

function mutateSetSlot(
  current: Composition,
  componentId: string,
  patch: z.infer<typeof SlotPatchSchema>,
): Composition {
  return {
    ...current,
    components: current.components.map((c) => {
      if (c.id !== componentId) return c;
      // The component-patch service has its own type-mismatch guard; we
      // forward the merge here so the in-memory preview reflects what
      // the apply will produce. Mismatches surface as a validation
      // failure on the server.
      return { ...c, ...patch } as Component;
    }),
  };
}
