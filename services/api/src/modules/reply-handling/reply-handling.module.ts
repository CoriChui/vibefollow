/**
 * ReplyHandlingModule — NestJS module for processing inbound email replies.
 *
 * Registers:
 *  - InboundWebhookController: POST /api/webhooks/inbound — Basic-auth protected,
 *    receives Postmark Inbound webhook payloads.
 *  - ReplyService: persists Reply rows and threads them to originating Drafts.
 *
 * Imports:
 *  - PrismaModule: provides PrismaService for database access.
 *  - EmailSendingModule is NOT imported here to avoid circular deps;
 *    instead EmailSendLogRepository is provided directly (it has no internal deps
 *    beyond PrismaService which is globally available via PrismaModule).
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { EmailSendLogRepository } from '../email-sending/hallucination-log/email-send-log.repository.js';
import { InboundWebhookController } from './inbound-webhook.controller.js';
import { ReplyService } from './reply.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [InboundWebhookController],
  providers: [ReplyService, EmailSendLogRepository],
  exports: [ReplyService],
})
export class ReplyHandlingModule {}
