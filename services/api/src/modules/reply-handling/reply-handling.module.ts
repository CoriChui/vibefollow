/**
 * ReplyHandlingModule — NestJS module for processing inbound email replies.
 *
 * Registers:
 *  - InboundWebhookController: POST /api/webhooks/inbound — Basic-auth protected,
 *    receives Postmark Inbound webhook payloads.
 *  - ReplyService: persists Reply rows and threads them to originating Drafts.
 *  - ReplyCopilotAnalyserService: single-call classify+extract+draft+auto-suppression (feature 10).
 *  - ToneAnalyserService: kept for deprecation path; no longer called by ReplyService.
 *  - ToneAnthropicProvider: module-local Anthropic client (avoids cross-module coupling with ai-engine).
 *
 * Imports:
 *  - PrismaModule: provides PrismaService for database access.
 *  - ConfigModule is globally registered by AppModule so ConfigService is available here.
 *  - EmailSendingModule is NOT imported here to avoid circular deps;
 *    instead EmailSendLogRepository is provided directly (it has no internal deps
 *    beyond PrismaService which is globally available via PrismaModule).
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { EmailSendLogRepository } from '../email-sending/hallucination-log/email-send-log.repository.js';
import { InboundWebhookController } from './inbound-webhook.controller.js';
import { ReplyService } from './reply.service.js';
import { RepliesController } from './replies.controller.js';
import { RepliesService } from './replies.service.js';
import { ReplyCopilotAnalyserService } from './reply-copilot-analyser.service.js';
import { ToneAnalyserService } from './tone-analyser.service.js';
import { ToneAnthropicProvider } from './tone-anthropic.provider.js';

@Module({
  imports: [PrismaModule],
  controllers: [InboundWebhookController, RepliesController],
  providers: [
    ReplyService,
    RepliesService,
    EmailSendLogRepository,
    ReplyCopilotAnalyserService,
    ToneAnalyserService,
    ToneAnthropicProvider,
  ],
  exports: [ReplyService, ReplyCopilotAnalyserService],
})
export class ReplyHandlingModule {}
