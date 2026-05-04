/**
 * ChatToolRegistry — registers the 4 read tools at module init.
 *
 * Creates a local ToolRegistry instance and registers the tools.
 * The orchestrator calls registry.execute() to dispatch tool calls.
 */

import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ToolRegistry } from '@ai-revenue-manager/mcp-tools';
import { afGetMetricsTool } from './tools/af-get-metrics.tool.js';
import { afGetUserProfileTool } from './tools/af-get-user-profile.tool.js';
import { afListUsersTool } from './tools/af-list-users.tool.js';
import { afSearchKbTool } from './tools/af-search-kb.tool.js';

@Injectable()
export class ChatToolRegistry implements OnModuleInit {
  private readonly logger = new Logger(ChatToolRegistry.name);
  private readonly registry = new ToolRegistry();

  onModuleInit(): void {
    this.registry.register(afGetMetricsTool);
    this.registry.register(afGetUserProfileTool);
    this.registry.register(afListUsersTool);
    this.registry.register(afSearchKbTool);
    this.logger.log('Chat tool registry initialized with 4 read tools');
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
