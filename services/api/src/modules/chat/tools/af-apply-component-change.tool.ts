/**
 * af_apply_component_change tool
 *
 * Apply a previously-previewed component change. Dispatches by the
 * `operation` field stored in the pending action's args (set_slot,
 * set_style, add, remove). The orchestrator's confirmation gate
 * consumes the token before invoking this handler — by the time we
 * land here, the founder has approved.
 *
 * Destructive: true | ConfirmationRequired: true | Scopes: ['templates:write']
 */

import { z } from 'zod';
import { defineTool } from '@ai-revenue-manager/mcp-tools';
import type { ChatToolServices } from '../chat.types.js';
import type {
  AddComponentSpec,
  PatchResult,
  SlotPatch,
} from '../../templates/components/component-patch.service.js';

const OperationSchema = z.enum(['set_slot', 'set_style', 'add', 'remove']);

export const afApplyComponentChangeTool = defineTool({
  name: 'af_apply_component_change',
  description:
    'Apply a previously-previewed change to EXACTLY ONE component (identified by ' +
    'componentId for set_slot / set_style / remove). Operation + targets + payload are ' +
    'pulled from the pending action stored when the matching af_preview_* tool ran. The ' +
    'componentId boundary is hard: adjacent components MUST NOT be modified. Always ' +
    'preview first; never call this without a confirmationToken.',
  destructive: true,
  confirmationRequired: true,
  idempotencyRequired: true,
  scopes: ['templates:write'] as const,
  inputSchema: z.object({
    operation: OperationSchema,
    templateId: z.string().uuid(),
    componentId: z
      .string()
      .optional()
      .describe(
        'UUID of the SINGLE component being changed (required for set_slot / set_style / ' +
          'remove). This is a hard boundary: only the component with this exact id will be ' +
          'touched. To change two components, run two preview/apply cycles.',
      ),
    patch: z.record(z.unknown()).optional(),
    overrides: z.record(z.unknown()).optional(),
    merge: z.boolean().optional(),
    spec: z.object({ type: z.string(), data: z.record(z.unknown()).optional() }).optional(),
    confirmationToken: z.string().optional(),
  }),
  handler: async (args, ctx) => {
    const services = ctx.services as ChatToolServices;
    const { componentPatch } = services;
    if (!componentPatch) throw new Error('componentPatch service not wired');

    let result: PatchResult;
    switch (args.operation) {
      case 'set_slot':
        if (!args.componentId || !args.patch) {
          throw new Error('set_slot requires componentId and patch');
        }
        result = await componentPatch.setComponentSlot({
          projectId: ctx.projectId,
          templateId: args.templateId,
          componentId: args.componentId,
          founderId: ctx.founderId,
          patch: args.patch as unknown as SlotPatch,
        });
        break;
      case 'set_style':
        if (!args.componentId || !args.overrides) {
          throw new Error('set_style requires componentId and overrides');
        }
        result = await componentPatch.setComponentStyle({
          projectId: ctx.projectId,
          templateId: args.templateId,
          componentId: args.componentId,
          founderId: ctx.founderId,
          overrides: args.overrides,
          merge: args.merge,
        });
        break;
      case 'add':
        if (!args.spec) throw new Error('add requires spec');
        result = await componentPatch.addComponent({
          projectId: ctx.projectId,
          templateId: args.templateId,
          founderId: ctx.founderId,
          spec: args.spec as AddComponentSpec,
        });
        break;
      case 'remove':
        if (!args.componentId) throw new Error('remove requires componentId');
        result = await componentPatch.removeComponent({
          projectId: ctx.projectId,
          templateId: args.templateId,
          componentId: args.componentId,
          founderId: ctx.founderId,
        });
        break;
    }

    return {
      ok: true as const,
      operation: args.operation,
      templateId: result.templateId,
      newVersionId: result.newVersionId,
      parentVersionId: result.parentVersionId,
    };
  },
});
