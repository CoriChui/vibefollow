/**
 * ReplyHandlingModule — NestJS module for processing inbound email replies.
 *
 * Registers:
 *  - InboundWebhookController: POST /api/webhooks/inbound — Basic-auth protected,
 *    receives Postmark Inbound webhook payloads.
 *  - ReplyService: persists Reply rows and threads them to originating Drafts.
 *  - ReplyCopilotAnalyserService: single-call classify+extract+draft+auto-suppression (feature 10).
 *  - ReplyDraftService: approve/skip/edit/regenerate + REQ-072 orchestration (feature 10 task 3).
 *  - ToneAnalyserService: kept for deprecation path; no longer called by ReplyService.
 *  - ToneAnthropicProvider: module-local Anthropic client (avoids cross-module coupling with ai-engine).
 *
 * Imports:
 *  - PrismaModule: provides PrismaService for database access.
 *  - ConfigModule is globally registered by AppModule so ConfigService is available here.
 *  - EmailSendingModule: provides SendOrchestrator for ReplyDraftService.
 *  - ProjectsModule: provides ProjectsService for ownership checks.
 *  - AgentActionWriter: wired directly (from ChatModule pattern) — provided locally to avoid
 *    importing the full ChatModule.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { EmailSendingModule } from '../email-sending/email-sending.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { WebhooksModule } from '../webhooks/webhooks.module.js';
import { EmailSendLogRepository } from '../email-sending/hallucination-log/email-send-log.repository.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';
import { InboundWebhookController } from './inbound-webhook.controller.js';
import { ReplyService } from './reply.service.js';
import { RepliesController } from './replies.controller.js';
import { RepliesService } from './replies.service.js';
import { ReplyDraftService } from './reply-draft.service.js';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';
import { ReplyForwarderService } from './reply-forwarder.service.js';
import { ToneAnalyserService } from './tone-analyser.service.js';
import { ToneAnthropicProvider } from './tone-anthropic.provider.js';

@Module({
  // WebhooksModule exports WebhookEmitter so the inbound webhook controller
  // can fan out the outbound email.replied event after tone classification.
  imports: [PrismaModule, EmailSendingModule, ProjectsModule, WebhooksModule],
  controllers: [InboundWebhookController, RepliesController],
  providers: [
    ReplyService,
    RepliesService,
    ReplyDraftService,
    EmailSendLogRepository,
    ReplyCopilotAnalyserService,
    ReplyForwarderService,
    ToneAnalyserService,
    ToneAnthropicProvider,
    AgentActionWriter,
  ],
  exports: [ReplyService, ReplyCopilotAnalyserService, ReplyDraftService],
})
export class ReplyHandlingModule {}
