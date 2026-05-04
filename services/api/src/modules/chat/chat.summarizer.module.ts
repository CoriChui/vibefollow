/**
 * ChatSummarizerModule — registers the chat-summarizer BullMQ queue and processor.
 *
 * The queue is NOT part of the global QueuesModule (which owns the core operational
 * queues: ingest, trigger-rules, drafts-deadline, lifecycle, monthly-usage).
 * ChatSummarizerModule self-registers its own queue via BullModule.registerQueue.
 *
 * Exports BullModule so that ChatModule (which provides ChatSessionService) can inject
 * the queue via @InjectQueue('chat-summarizer').
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import {
  ChatSummarizerProcessor,
  CHAT_SUMMARIZER_QUEUE_NAME,
} from './chat.summarizer.processor.js';

@Module({
  imports: [
    PrismaModule,
    AiEngineModule,
    BullModule.registerQueue({ name: CHAT_SUMMARIZER_QUEUE_NAME }),
  ],
  providers: [ChatSummarizerProcessor],
  exports: [BullModule],
})
export class ChatSummarizerModule {}
