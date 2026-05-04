/**
 * McpLoopbackModule
 *
 * Exposes internal HTTP endpoints consumed by the MCP stdio server.
 * Authentication uses MCP API keys (AF_MCP_ prefix) via McpKeyAuthGuard.
 *
 * Imports:
 *   PrismaModule         — database access
 *   ApiKeysModule        — ApiKeyService (for key resolution + type enforcement)
 *   AiEngineModule       — EmbeddingAdapter (for af_search_kb)
 *   KnowledgeBaseModule  — KnowledgeRagService (for af_search_kb)
 *   TrackedUsersModule   — TrackedUsersService (for af_list_users, af_get_user_profile)
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { KnowledgeBaseModule } from '../knowledge-base/index.js';
import { TrackedUsersModule } from '../tracked-users/tracked-users.module.js';
import { ConfirmationModule } from '../chat/confirmation/confirmation.module.js';
import { McpKeyAuthGuard } from './mcp-key-auth.guard.js';
import { McpLoopbackService } from './mcp-loopback.service.js';
import { McpLoopbackController } from './mcp-loopback.controller.js';
import { McpResourcesRegistry } from './mcp-resources.registry.js';
import { McpRateLimitService } from './mcp-rate-limit.service.js';
import { McpRateLimitGuard } from './mcp-rate-limit.guard.js';

@Module({
  imports: [
    PrismaModule,
    ApiKeysModule,
    AiEngineModule,
    KnowledgeBaseModule,
    TrackedUsersModule,
    ConfirmationModule,
  ],
  controllers: [McpLoopbackController],
  providers: [
    McpKeyAuthGuard,
    McpLoopbackService,
    McpResourcesRegistry,
    McpRateLimitService,
    McpRateLimitGuard,
  ],
})
export class McpLoopbackModule {}
