/**
 * TOOL_DEFINITIONS — sorted alphabetically by tool name.
 *
 * Byte-stable across calls (business_rule 2): sorted, no Date.now(), no random IDs.
 * Used in the Anthropic Messages API `tools` parameter for the chat agent loop.
 */

import type { ToolDefinitionSpec } from '@ai-revenue-manager/mcp-tools';
import { afApplyTemplatePatchTool } from './tools/af-apply-template-patch.tool.js';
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
import { afListUsersTool } from './tools/af-list-users.tool.js';
import { afPauseAudienceTool } from './tools/af-pause-audience.tool.js';
import { afPauseProjectTool } from './tools/af-pause-project.tool.js';
import { afPauseSequenceTool } from './tools/af-pause-sequence.tool.js';
import { afPauseUserTool } from './tools/af-pause-user.tool.js';
import { afPostponeDraftTool } from './tools/af-postpone-draft.tool.js';
import { afProposeTemplatePatchTool } from './tools/af-propose-template-patch.tool.js';
import { afResumeProjectTool } from './tools/af-resume-project.tool.js';
import { afResumeSequenceTool } from './tools/af-resume-sequence.tool.js';
import { afResumeUserTool } from './tools/af-resume-user.tool.js';
import { afRevertTemplateToVersionTool } from './tools/af-revert-template-to-version.tool.js';
import { afRevokeApiKeyTool } from './tools/af-revoke-api-key.tool.js';
import { afSaveAudienceTool } from './tools/af-save-audience.tool.js';
import { afSearchKbTool } from './tools/af-search-kb.tool.js';
import { afSendTestEmailTool } from './tools/af-send-test-email.tool.js';
import { afSkipDraftTool } from './tools/af-skip-draft.tool.js';
import { afSummarizeRepliesTool } from './tools/af-summarize-replies.tool.js';
import { afToggleTriggerRuleTool } from './tools/af-toggle-trigger-rule.tool.js';

/**
 * All 31 tools sorted alphabetically by name.
 * Order: af_apply_template_patch, af_approve_draft, af_change_settings,
 *        af_clone_trigger_rule, af_compose_reply_draft, af_compose_trigger_rule,
 *        af_create_sequence, af_delete_trigger_rule, af_edit_draft,
 *        af_enroll_user_in_sequence, af_get_metrics, af_get_user_profile,
 *        af_list_audiences, af_list_users, af_pause_audience, af_pause_project,
 *        af_pause_sequence, af_pause_user, af_postpone_draft,
 *        af_propose_template_patch, af_resume_project, af_resume_sequence,
 *        af_resume_user, af_revert_template_to_version, af_revoke_api_key,
 *        af_save_audience, af_search_kb, af_send_test_email, af_skip_draft,
 *        af_summarize_replies, af_toggle_trigger_rule
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const TOOL_DEFINITIONS: readonly ToolDefinitionSpec<any, any>[] = Object.freeze([
  afApplyTemplatePatchTool,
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
  afListUsersTool,
  afPauseAudienceTool,
  afPauseProjectTool,
  afPauseSequenceTool,
  afPauseUserTool,
  afPostponeDraftTool,
  afProposeTemplatePatchTool,
  afResumeProjectTool,
  afResumeSequenceTool,
  afResumeUserTool,
  afRevertTemplateToVersionTool,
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function describeField(field: any): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
  const typeName: string = field?._def?.typeName ?? 'ZodString';
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
  const description: string | undefined = field?._def?.description;

  const base: Record<string, unknown> = {};
  if (description) base['description'] = description;

  if (typeName === 'ZodOptional' || typeName === 'ZodDefault') {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    return { ...describeField(field._def.innerType), ...base };
  }
  if (typeName === 'ZodEnum') {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    return { type: 'string', enum: field._def.values, ...base };
  }
  if (typeName === 'ZodNumber' || typeName === 'ZodEffects') {
    return { type: 'number', ...base };
  }
  if (typeName === 'ZodBoolean') {
    return { type: 'boolean', ...base };
  }
  return { type: 'string', ...base };
}
