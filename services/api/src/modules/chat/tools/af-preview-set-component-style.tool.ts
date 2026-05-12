/**
 * af_preview_set_component_style tool
 *
 * Preview applying bounded style overrides to a specific component
 * (font-size, font-style, padding, color, …). Returns before/after HTML
 * and a pre-bound confirmation token for af_apply_component_change.
 *
 * Destructive: false | ConfirmationRequired: false | Scopes: ['templates:read']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';
import type { Composition } from '../../templates/components/types.js';

// Mirrors ComponentStyleOverrides — closed-set values keep email-client
// compatibility predictable. Every field is optional; the merge default
// is `true` (override merges with existing).

const StyleOverridesSchema = z
  .object({
    fontSize: z.enum(['12px', '14px', '16px', '18px', '22px', '28px', '32px', '40px']).optional(),
    fontStyle: z.enum(['normal', 'italic']).optional(),
    fontWeight: z.enum(['400', '500', '600', '700']).optional(),
    color: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .optional(),
    lineHeight: z.enum(['1.2', '1.4', '1.6', '1.8', '2.0']).optional(),
    textAlign: z.enum(['left', 'center', 'right']).optional(),
    textTransform: z.enum(['none', 'uppercase']).optional(),
    letterSpacing: z.enum(['normal', '0.05em', '0.1em', '0.18em']).optional(),
    paddingTop: z.enum(['0', 'xs', 'sm', 'md', 'lg', 'xl', '2xl']).optional(),
    paddingRight: z.enum(['0', 'xs', 'sm', 'md', 'lg', 'xl', '2xl']).optional(),
    paddingBottom: z.enum(['0', 'xs', 'sm', 'md', 'lg', 'xl', '2xl']).optional(),
    paddingLeft: z.enum(['0', 'xs', 'sm', 'md', 'lg', 'xl', '2xl']).optional(),
    paddingX: z.enum(['0', 'xs', 'sm', 'md', 'lg', 'xl', '2xl']).optional(),
    paddingY: z.enum(['0', 'xs', 'sm', 'md', 'lg', 'xl', '2xl']).optional(),
    borderTop: z.enum(['none', 'hairline', 'thin', 'medium']).optional(),
    borderRight: z.enum(['none', 'hairline', 'thin', 'medium']).optional(),
    borderBottom: z.enum(['none', 'hairline', 'thin', 'medium']).optional(),
    borderLeft: z.enum(['none', 'hairline', 'thin', 'medium']).optional(),
    borderColor: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .optional(),
    borderStyle: z.enum(['none', 'solid', 'dashed']).optional(),
    borderRadius: z.enum(['none', 'sm', 'md', 'lg']).optional(),
    backgroundColor: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .optional(),
  })
  .strict();

export const afPreviewSetComponentStyleTool = defineTool({
  name: 'af_preview_set_component_style',
  description:
    'Preview applying bounded style overrides to EXACTLY ONE component, identified by ' +
    'componentId (font-size, font-style, color, padding, border, etc.). Adjacent components ' +
    'MUST NOT be modified — if the founders intent requires editing more than one, call ' +
    'this tool once per componentId. Returns before/after HTML and a confirmationToken bound ' +
    'to af_apply_component_change. Pick values strictly from the enum sets — no free-form CSS.',
  destructive: false,
  confirmationRequired: false,
  idempotencyRequired: false,
  scopes: ['templates:read'] as const,
  inputSchema: z.object({
    templateId: z.string().uuid(),
    componentId: z
      .string()
      .describe(
        'UUID of the SINGLE component to edit — get from af_list_components. This is a hard ' +
          'boundary: only the component with this exact id will be touched. To change two ' +
          'components, call this tool twice with two different componentIds.',
      ),
    overrides: StyleOverridesSchema,
    merge: z
      .boolean()
      .optional()
      .describe('When true (default), merge with existing overrides; when false, replace.'),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { componentPatch, confirmationStore } = services;
    if (!componentPatch) throw new Error('componentPatch service not wired');

    const merge = args.merge ?? true;
    const result = await componentPatch.preview({
      projectId: ctx.projectId,
      templateId: args.templateId,
      founderId: ctx.founderId,
      mutate: (current) => mutateSetStyle(current, args.componentId, args.overrides, merge),
    });

    let confirmationToken: string | null = null;
    let confirmationExpiresAt: string | null = null;
    if (confirmationStore) {
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      try {
        confirmationToken = await confirmationStore.create({
          toolName: 'af_apply_component_change',
          args: {
            operation: 'set_style',
            templateId: args.templateId,
            componentId: args.componentId,
            overrides: args.overrides,
            merge,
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
      operation: 'set_style' as const,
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

function mutateSetStyle(
  current: Composition,
  componentId: string,
  overrides: z.infer<typeof StyleOverridesSchema>,
  merge: boolean,
): Composition {
  return {
    ...current,
    components: current.components.map((c) => {
      if (c.id !== componentId) return c;
      return {
        ...c,
        styleOverrides: merge ? { ...(c.styleOverrides ?? {}), ...overrides } : overrides,
      };
    }),
  };
}
