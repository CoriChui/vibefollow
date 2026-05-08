/**
 * TOOL_DEFINITIONS — sorted alphabetically by tool name.
 *
 * Byte-stable across calls (business_rule 2): sorted, no Date.now(), no random IDs.
 * Used in the Anthropic Messages API `tools` parameter for the chat agent loop.
 */

import type { ToolDefinitionSpec } from '@ai-revenue-manager/mcp-tools';
import { afApplyComponentChangeTool } from './tools/af-apply-component-change.tool.js';
import { afApproveDraftTool } from './tools/af-approve-draft.tool.js';
import { afChangeSettingsTool } from './tools/af-change-settings.tool.js';
import { afCloneTriggerRuleTool } from './tools/af-clone-trigger-rule.tool.js';
import { afComposeReplyDraftTool } from './tools/af-compose-reply-draft.tool.js';
import { afComposeTriggerRuleTool } from './tools/af-compose-trigger-rule.tool.js';
import { afCreateSequenceTool } from './tools/af-create-sequence.tool.js';
import { afDeleteTriggerRuleTool } from './tools/af-delete-trigger-rule.tool.js';
import { afEditDraftTool } from './tools/af-edit-draft.tool.js';
import { afEnrollUserInSequenceTool } from './tools/af-enroll-user-in-sequence.tool.js';
import { afGetMetricsTool } from './tools/af-get-metrics.tool.js';
import { afGetUserProfileTool } from './tools/af-get-user-profile.tool.js';
import { afListAudiencesTool } from './tools/af-list-audiences.tool.js';
import { afListComponentsTool } from './tools/af-list-components.tool.js';
import { afListTemplatesTool } from './tools/af-list-templates.tool.js';
import { afListUsersTool } from './tools/af-list-users.tool.js';
import { afPauseAudienceTool } from './tools/af-pause-audience.tool.js';
import { afPauseProjectTool } from './tools/af-pause-project.tool.js';
import { afPauseSequenceTool } from './tools/af-pause-sequence.tool.js';
import { afPauseUserTool } from './tools/af-pause-user.tool.js';
import { afPostponeDraftTool } from './tools/af-postpone-draft.tool.js';
import { afPreviewAddComponentTool } from './tools/af-preview-add-component.tool.js';
import { afPreviewRemoveComponentTool } from './tools/af-preview-remove-component.tool.js';
import { afPreviewSetComponentSlotTool } from './tools/af-preview-set-component-slot.tool.js';
import { afPreviewSetComponentStyleTool } from './tools/af-preview-set-component-style.tool.js';
import { afResumeProjectTool } from './tools/af-resume-project.tool.js';
import { afResumeSequenceTool } from './tools/af-resume-sequence.tool.js';
import { afResumeUserTool } from './tools/af-resume-user.tool.js';
import { afRevokeApiKeyTool } from './tools/af-revoke-api-key.tool.js';
import { afSaveAudienceTool } from './tools/af-save-audience.tool.js';
import { afSearchKbTool } from './tools/af-search-kb.tool.js';
import { afSendTestEmailTool } from './tools/af-send-test-email.tool.js';
import { afSkipDraftTool } from './tools/af-skip-draft.tool.js';
import { afSummarizeRepliesTool } from './tools/af-summarize-replies.tool.js';
import { afToggleTriggerRuleTool } from './tools/af-toggle-trigger-rule.tool.js';

/**
 * Sorted alphabetically by tool name. Byte-stable across calls
 * (business_rule 2): no Date.now(), no random IDs. Used in the
 * Anthropic Messages API `tools` parameter for the chat agent loop.
 *
 * Template editing surface (v2 component pipeline):
 *   af_list_components, af_list_templates,
 *   af_preview_add_component, af_preview_remove_component,
 *   af_preview_set_component_slot, af_preview_set_component_style,
 *   af_apply_component_change.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const TOOL_DEFINITIONS: readonly ToolDefinitionSpec<any, any>[] = Object.freeze([
  afApplyComponentChangeTool,
  afApproveDraftTool,
  afChangeSettingsTool,
  afCloneTriggerRuleTool,
  afComposeReplyDraftTool,
  afComposeTriggerRuleTool,
  afCreateSequenceTool,
  afDeleteTriggerRuleTool,
  afEditDraftTool,
  afEnrollUserInSequenceTool,
  afGetMetricsTool,
  afGetUserProfileTool,
  afListAudiencesTool,
  afListComponentsTool,
  afListTemplatesTool,
  afListUsersTool,
  afPauseAudienceTool,
  afPauseProjectTool,
  afPauseSequenceTool,
  afPauseUserTool,
  afPostponeDraftTool,
  afPreviewAddComponentTool,
  afPreviewRemoveComponentTool,
  afPreviewSetComponentSlotTool,
  afPreviewSetComponentStyleTool,
  afResumeProjectTool,
  afResumeSequenceTool,
  afResumeUserTool,
  afRevokeApiKeyTool,
  afSaveAudienceTool,
  afSearchKbTool,
  afSendTestEmailTool,
  afSkipDraftTool,
  afSummarizeRepliesTool,
  afToggleTriggerRuleTool,
]);

/**
 * Anthropic-shaped tool definitions for the Messages API.
 * Derived from TOOL_DEFINITIONS — same sort order guaranteed.
 */
export const ANTHROPIC_TOOL_PARAMS = Object.freeze(
  TOOL_DEFINITIONS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: {
      type: 'object' as const,
      // zodToJsonSchema is heavy — for read-only MVP we inline the schema shape
      // by extracting it from the Zod schema's _def.
      // We rely on the Zod schema to validate args at execute() time; the schema
      // passed to Anthropic is used only for the LLM to understand the tool shape.
      properties: extractProperties(tool.inputSchema),
    },
  })),
);

/**
 * Extracts a plain JSON Schema `properties` object from a Zod object schema.
 * Light-weight alternative to zod-to-json-schema for MVP.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractProperties(schema: any): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call
  const shape = schema?._def?.shape?.() ?? schema?._def?.innerType?._def?.shape?.() ?? {};
  const props: Record<string, unknown> = {};
  for (const [key, fieldSchema] of Object.entries(shape as Record<string, unknown>)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    props[key] = describeField(fieldSchema as any);
  }
  return props;
}

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
function describeField(field: any): Record<string, unknown> {
  const typeName: string = field?._def?.typeName ?? 'ZodString';
  const description: string | undefined = field?._def?.description;

  const base: Record<string, unknown> = {};
  if (description) base['description'] = description;

  if (typeName === 'ZodOptional' || typeName === 'ZodDefault' || typeName === 'ZodNullable') {
    return { ...describeField(field._def.innerType), ...base };
  }
  if (typeName === 'ZodEnum') {
    return { type: 'string', enum: field._def.values, ...base };
  }
  if (typeName === 'ZodNumber' || typeName === 'ZodEffects') {
    return { type: 'number', ...base };
  }
  if (typeName === 'ZodBoolean') {
    return { type: 'boolean', ...base };
  }
  if (typeName === 'ZodObject') {
    // Nested object — recurse so the LLM sees a real object schema instead of
    // being told the field is a string and stringifying its payload.
    return {
      type: 'object',
      properties: extractProperties(field),
      ...base,
    };
  }
  if (typeName === 'ZodArray') {
    return {
      type: 'array',
      items: describeField(field._def.type),
      ...base,
    };
  }
  if (typeName === 'ZodRecord' || typeName === 'ZodMap') {
    // Open-key object (record / dictionary). Anthropic's tool schema
    // accepts `additionalProperties` for value-shape hints; falling back
    // to a generic object lets the LLM emit any-key payloads correctly.
    return {
      type: 'object',
      additionalProperties: field._def.valueType ? describeField(field._def.valueType) : true,
      ...base,
    };
  }
  if (typeName === 'ZodUnion' || typeName === 'ZodDiscriminatedUnion') {
    const options: any[] = field._def.options ?? [];
    return {
      anyOf: options.map((o) => describeField(o)),
      ...base,
    };
  }
  if (typeName === 'ZodLiteral') {
    const value = field._def.value;
    return {
      type:
        typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string',
      enum: [value],
      ...base,
    };
  }
  if (typeName === 'ZodTuple') {
    const items: any[] = field._def.items ?? [];
    return {
      type: 'array',
      items: items.map((i) => describeField(i)),
      ...base,
    };
  }
  return { type: 'string', ...base };
}
/* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
