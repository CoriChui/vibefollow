/**
 * ChatModule — NestJS module for the in-app chat feature.
 *
 * Provides:
 *   - ChatOrchestrator: agent loop driving the Anthropic Messages API
 *   - ChatSessionService: Prisma wrapper for session persistence
 *   - ChatToolRegistry: registers 4 read-only tools at module init
 *   - ChatSummarizerModule: background BullMQ worker for conversation compression
 *
 * Imports:
 *   - PrismaModule: database access
 *   - AiEngineModule: AnthropicProvider + EmbeddingAdapter (exported)
 *   - KnowledgeBaseModule: KnowledgeRagService (exported)
 *   - TrackedUsersModule: TrackedUsersService (exported)
 *   - ChatSummarizerModule: registers chat-summarizer queue + processor
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { KnowledgeBaseModule } from '../knowledge-base/index.js';
import { TrackedUsersModule } from '../tracked-users/tracked-users.module.js';
import { ChatOrchestrator } from './chat.orchestrator.js';
import { ChatSessionService } from './chat.session.service.js';
import { ChatToolRegistry } from './chat.tool-registry.js';
import { ChatController } from './chat.controller.js';
import { ChatBudgetService } from './chat.budget.service.js';
import { ChatSummarizerModule } from './chat.summarizer.module.js';
import { ConfirmationModule } from './confirmation/confirmation.module.js';
import { ChatModelRouterService } from './model-router/chat-model-router.service.js';

@Module({
  imports: [
    PrismaModule,
    AiEngineModule,
    KnowledgeBaseModule,
    TrackedUsersModule,
    ChatSummarizerModule,
    ConfirmationModule,
  ],
  controllers: [ChatController],
  providers: [
    ChatOrchestrator,
    ChatSessionService,
    ChatToolRegistry,
    ChatBudgetService,
    ChatModelRouterService,
  ],
  exports: [ChatOrchestrator, ChatSessionService],
})
export class ChatModule {}
