/**
 * ChatModule — NestJS module for the in-app chat feature.
 *
 * Provides:
 *   - ChatOrchestrator: agent loop driving the Anthropic Messages API
 *   - ChatSessionService: Prisma wrapper for session persistence
 *   - ChatToolRegistry: registers 15 tools (4 read + 11 write) at module init
 *   - ChatSummarizerModule: background BullMQ worker for conversation compression
 *   - AgentActionWriter: transactional wrapper for write-tool AgentAction logging
 *
 * Imports:
 *   - PrismaModule: database access
 *   - AiEngineModule: AnthropicProvider + EmbeddingAdapter (exported)
 *   - KnowledgeBaseModule: KnowledgeRagService (exported)
 *   - TrackedUsersModule: TrackedUsersService (exported)
 *   - DraftsModule: DraftActionsService (exported)
 *   - SettingsModule: SettingsService (exported)
 *   - ApiKeysModule: ApiKeyService (exported)
 *   - ProjectsModule: ProjectsService (exported)
 *   - TemplatesModule: TemplatePatchService (exported)
 *   - TriggerRulesModule: DryRunCountService (exported)
 *   - ReplyHandlingModule: ReplyDraftService (exported) — reply-copilot tools
 *   - AudiencesModule: AudiencesService (exported) — audience tools
 *   - SequencesModule: SequencesService + SequenceEnrollmentService (exported) — sequence tools
 *   - ChatSummarizerModule: registers chat-summarizer queue + processor
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { KnowledgeBaseModule } from '../knowledge-base/index.js';
import { TrackedUsersModule } from '../tracked-users/tracked-users.module.js';
import { DraftsModule } from '../drafts/drafts.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { TriggerRulesModule } from '../trigger-rules/trigger-rules.module.js';
import { ReplyHandlingModule } from '../reply-handling/reply-handling.module.js';
import { AudiencesModule } from '../audiences/audiences.module.js';
import { SequencesModule } from '../sequences/sequences.module.js';
import { EmailSendingModule } from '../email-sending/email-sending.module.js';
import { InsightsModule } from '../insights/insights.module.js';
import { ChatOrchestrator } from './chat.orchestrator.js';
import { ChatSessionService } from './chat.session.service.js';
import { ChatToolRegistry } from './chat.tool-registry.js';
import { ChatController } from './chat.controller.js';
import { ChatBudgetService } from './chat.budget.service.js';
import { ChatSummarizerModule } from './chat.summarizer.module.js';
import { ConfirmationModule } from './confirmation/confirmation.module.js';
import { ChatModelRouterService } from './model-router/chat-model-router.service.js';
import { AgentActionWriter } from './agent-action-writer.service.js';
import { VoiceCampaignParserService } from './voice-campaign-parser.service.js';
import { VoiceCampaignEvaluator } from './voice-campaign-evaluator.service.js';
import { ChatTranscribeController } from './transcribe.controller.js';
import { VoiceCampaignController } from './voice-campaign.controller.js';
import { ChatTranscribeService } from './transcribe.service.js';
import { MetricsCatalogueService } from './metrics-catalogue.service.js';

@Module({
  imports: [
    PrismaModule,
    AiEngineModule,
    KnowledgeBaseModule,
    TrackedUsersModule,
    DraftsModule,
    SettingsModule,
    ApiKeysModule,
    ProjectsModule,
    TemplatesModule,
    TriggerRulesModule,
    ReplyHandlingModule,
    AudiencesModule,
    SequencesModule,
    EmailSendingModule,
    InsightsModule,
    ChatSummarizerModule,
    ConfirmationModule,
  ],
  controllers: [ChatController, ChatTranscribeController, VoiceCampaignController],
  providers: [
    ChatOrchestrator,
    ChatSessionService,
    ChatToolRegistry,
    ChatBudgetService,
    ChatModelRouterService,
    AgentActionWriter,
    ChatTranscribeService,
    MetricsCatalogueService,
    VoiceCampaignParserService,
    VoiceCampaignEvaluator,
  ],
  exports: [
    ChatOrchestrator,
    ChatSessionService,
    VoiceCampaignParserService,
    VoiceCampaignEvaluator,
  ],
})
export class ChatModule {}
