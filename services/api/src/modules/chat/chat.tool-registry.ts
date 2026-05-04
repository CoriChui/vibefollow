/**
 * ChatToolRegistry — registers all 15 chat tools (4 read + 11 write) at module init.
 *
 * Creates a local ToolRegistry instance and registers the tools.
 * The orchestrator calls registry.execute() to dispatch tool calls.
 */

import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ToolRegistry } from '@ai-revenue-manager/mcp-tools';
import { afApproveDraftTool } from './tools/af-approve-draft.tool.js';
import { afChangeSettingsTool } from './tools/af-change-settings.tool.js';
import { afEditDraftTool } from './tools/af-edit-draft.tool.js';
import { afGetMetricsTool } from './tools/af-get-metrics.tool.js';
import { afGetUserProfileTool } from './tools/af-get-user-profile.tool.js';
import { afListUsersTool } from './tools/af-list-users.tool.js';
import { afPauseProjectTool } from './tools/af-pause-project.tool.js';
import { afPauseUserTool } from './tools/af-pause-user.tool.js';
import { afPostponeDraftTool } from './tools/af-postpone-draft.tool.js';
import { afResumeProjectTool } from './tools/af-resume-project.tool.js';
import { afResumeUserTool } from './tools/af-resume-user.tool.js';
import { afRevokeApiKeyTool } from './tools/af-revoke-api-key.tool.js';
import { afSearchKbTool } from './tools/af-search-kb.tool.js';
import { afSendTestEmailTool } from './tools/af-send-test-email.tool.js';
import { afSkipDraftTool } from './tools/af-skip-draft.tool.js';

@Injectable()
export class ChatToolRegistry implements OnModuleInit {
  private readonly logger = new Logger(ChatToolRegistry.name);
  private readonly registry = new ToolRegistry();

  onModuleInit(): void {
    // 4 read tools
    this.registry.register(afGetMetricsTool);
    this.registry.register(afGetUserProfileTool);
    this.registry.register(afListUsersTool);
    this.registry.register(afSearchKbTool);
    // 11 write tools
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
    this.logger.log('Chat tool registry initialized with 15 tools (4 read + 11 write)');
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
