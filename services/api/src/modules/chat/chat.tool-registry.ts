/**
 * ChatToolRegistry — registers all chat tools at module init.
 * Read tools include: af_get_metrics, af_get_user_profile, af_list_users,
 *             af_search_kb (founder's product KB),
 *             af_search_docs (Vibefollow's public docs.vibefollow.com),
 *             af_summarize_replies (read-only reply analytics),
 *             af_list_audiences (read-only audience list).
 * Write tools: 24 destructive tools requiring confirmation.
 *
 * Creates a local ToolRegistry instance and registers the tools.
 * The orchestrator calls registry.execute() to dispatch tool calls.
 */

import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ToolRegistry } from '@ai-revenue-manager/mcp-tools';
import { afApplyComponentChangeTool } from './tools/af-apply-component-change.tool.js';
import { afApproveDraftTool } from './tools/af-approve-draft.tool.js';
import { afChangeSettingsTool } from './tools/af-change-settings.tool.js';
import { afEditDraftTool } from './tools/af-edit-draft.tool.js';
import { afGetBrandProfileTool } from './tools/af-get-brand-profile.tool.js';
import { afGetEmailDomainTool } from './tools/af-get-email-domain.tool.js';
import { afGetMetricsTool } from './tools/af-get-metrics.tool.js';
import { afGetReplyThreadTool } from './tools/af-get-reply-thread.tool.js';
import { afGetSettingsTool } from './tools/af-get-settings.tool.js';
import { afListAgentActionsTool } from './tools/af-list-agent-actions.tool.js';
import { afListApiKeysTool } from './tools/af-list-api-keys.tool.js';
import { afListDraftsTool } from './tools/af-list-drafts.tool.js';
import { afListEventsTool } from './tools/af-list-events.tool.js';
import { afGenerateEventCurlTool } from './tools/af-generate-event-curl.tool.js';
import { afListInsightsTool } from './tools/af-list-insights.tool.js';
import { afListKeyActionsTool } from './tools/af-list-key-actions.tool.js';
import { afListMetricsTool } from './tools/af-list-metrics.tool.js';
import { afQueryMetricTool } from './tools/af-query-metric.tool.js';
import { afListProjectsTool } from './tools/af-list-projects.tool.js';
import { afListRepliesTool } from './tools/af-list-replies.tool.js';
import { afListSequencesTool } from './tools/af-list-sequences.tool.js';
import { afListTriggerRulesTool } from './tools/af-list-trigger-rules.tool.js';
import { afGetUserProfileTool } from './tools/af-get-user-profile.tool.js';
import { afListComponentsTool } from './tools/af-list-components.tool.js';
import { afListUsersTool } from './tools/af-list-users.tool.js';
import { afPauseProjectTool } from './tools/af-pause-project.tool.js';
import { afPauseUserTool } from './tools/af-pause-user.tool.js';
import { afPostponeDraftTool } from './tools/af-postpone-draft.tool.js';
import { afPreviewAddComponentTool } from './tools/af-preview-add-component.tool.js';
import { afPreviewRemoveComponentTool } from './tools/af-preview-remove-component.tool.js';
import { afPreviewSetComponentSlotTool } from './tools/af-preview-set-component-slot.tool.js';
import { afPreviewSetComponentStyleTool } from './tools/af-preview-set-component-style.tool.js';
import { afResumeProjectTool } from './tools/af-resume-project.tool.js';
import { afResumeUserTool } from './tools/af-resume-user.tool.js';
import { afRevokeApiKeyTool } from './tools/af-revoke-api-key.tool.js';
import { afSearchDocsTool } from './tools/af-search-docs.tool.js';
import { afSearchKbTool } from './tools/af-search-kb.tool.js';
import { afSendTestEmailTool } from './tools/af-send-test-email.tool.js';
import { afSkipDraftTool } from './tools/af-skip-draft.tool.js';
import { afCloneTriggerRuleTool } from './tools/af-clone-trigger-rule.tool.js';
import { afComposeTriggerRuleTool } from './tools/af-compose-trigger-rule.tool.js';
import { afComposeReplyDraftTool } from './tools/af-compose-reply-draft.tool.js';
import { afDeleteTriggerRuleTool } from './tools/af-delete-trigger-rule.tool.js';
import { afSummarizeRepliesTool } from './tools/af-summarize-replies.tool.js';
import { afToggleTriggerRuleTool } from './tools/af-toggle-trigger-rule.tool.js';
import { afSaveAudienceTool } from './tools/af-save-audience.tool.js';
import { afListAudiencesTool } from './tools/af-list-audiences.tool.js';
import { afListTemplatesTool } from './tools/af-list-templates.tool.js';
import { afPauseAudienceTool } from './tools/af-pause-audience.tool.js';
import { afCreateSequenceTool } from './tools/af-create-sequence.tool.js';
import { afEnrollUserInSequenceTool } from './tools/af-enroll-user-in-sequence.tool.js';
import { afPauseSequenceTool } from './tools/af-pause-sequence.tool.js';
import { afResumeSequenceTool } from './tools/af-resume-sequence.tool.js';

@Injectable()
export class ChatToolRegistry implements OnModuleInit {
  private readonly logger = new Logger(ChatToolRegistry.name);
  private readonly registry = new ToolRegistry();

  onModuleInit(): void {
    // Read / non-destructive tools (incl. component preview tools, which
    // are non-destructive but pre-bind a confirmation token for the
    // destructive af_apply_component_change to consume).
    this.registry.register(afGetBrandProfileTool);
    this.registry.register(afGetEmailDomainTool);
    this.registry.register(afGetMetricsTool);
    this.registry.register(afGetReplyThreadTool);
    this.registry.register(afGetSettingsTool);
    this.registry.register(afGetUserProfileTool);
    this.registry.register(afListAgentActionsTool);
    this.registry.register(afListApiKeysTool);
    this.registry.register(afListAudiencesTool);
    this.registry.register(afListComponentsTool);
    this.registry.register(afListDraftsTool);
    this.registry.register(afListEventsTool);
    this.registry.register(afGenerateEventCurlTool);
    this.registry.register(afListInsightsTool);
    this.registry.register(afListKeyActionsTool);
    this.registry.register(afListMetricsTool);
    this.registry.register(afQueryMetricTool);
    this.registry.register(afListProjectsTool);
    this.registry.register(afListRepliesTool);
    this.registry.register(afListSequencesTool);
    this.registry.register(afListTemplatesTool);
    this.registry.register(afListTriggerRulesTool);
    this.registry.register(afListUsersTool);
    this.registry.register(afPreviewAddComponentTool);
    this.registry.register(afPreviewRemoveComponentTool);
    this.registry.register(afPreviewSetComponentSlotTool);
    this.registry.register(afPreviewSetComponentStyleTool);
    this.registry.register(afSearchKbTool);
    this.registry.register(afSearchDocsTool);
    // Destructive tools (require confirmation).
    this.registry.register(afApplyComponentChangeTool);
    this.registry.register(afApproveDraftTool);
    this.registry.register(afChangeSettingsTool);
    this.registry.register(afEditDraftTool);
    this.registry.register(afPauseProjectTool);
    this.registry.register(afPauseUserTool);
    this.registry.register(afPostponeDraftTool);
    this.registry.register(afResumeProjectTool);
    this.registry.register(afResumeUserTool);
    this.registry.register(afRevokeApiKeyTool);
    this.registry.register(afSendTestEmailTool);
    this.registry.register(afSkipDraftTool);
    // 4 trigger-rule write tools
    this.registry.register(afCloneTriggerRuleTool);
    this.registry.register(afComposeTriggerRuleTool);
    this.registry.register(afDeleteTriggerRuleTool);
    this.registry.register(afToggleTriggerRuleTool);
    // 1 reply-copilot read tool
    this.registry.register(afSummarizeRepliesTool);
    // 1 reply-copilot write tool
    this.registry.register(afComposeReplyDraftTool);
    // 3 audience tools (1 read + 2 write)
    this.registry.register(afSaveAudienceTool);
    this.registry.register(afPauseAudienceTool);
    // 4 sequence tools (write)
    this.registry.register(afCreateSequenceTool);
    this.registry.register(afEnrollUserInSequenceTool);
    this.registry.register(afPauseSequenceTool);
    this.registry.register(afResumeSequenceTool);
    this.logger.log('Chat tool registry initialized with 46 tools (22 read + 24 write)');
  }

  async execute<O>(
    name: string,
    args: unknown,
    ctx: Parameters<ToolRegistry['execute']>[2],
  ): Promise<O> {
    return this.registry.execute<unknown, O>(name, args, ctx);
  }

  getRegistry(): ToolRegistry {
    return this.registry;
  }
}
