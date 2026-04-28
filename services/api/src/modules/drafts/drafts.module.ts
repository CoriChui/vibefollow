/**
 * DraftsModule — owns the drafts-deadline cron processor and scheduler.
 *
 * Scope (this task — task 2):
 *   - DraftsDeadlineScheduler: registers the per-minute BullMQ repeatable job.
 *   - DraftsDeadlineProcessor: processes due drafts on each tick.
 *
 * Out of scope (added in task 3):
 *   - DraftsController, DraftActionsService, DTOs — task 3 will add those
 *     providers and update this module accordingly.
 *
 * Imports:
 *   - PrismaModule: provides PrismaService (global, re-exported).
 *   - BullModule.registerQueue: ensures @InjectQueue(DraftsDeadline) resolves
 *     inside this module. The global BullModule.forRootAsync is registered
 *     by QueuesModule in AppModule.
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { DraftsDeadlineScheduler } from './drafts-deadline.scheduler.js';
import { DraftsDeadlineProcessor } from './drafts-deadline.processor.js';

@Module({
  imports: [PrismaModule, BullModule.registerQueue({ name: QueueName.DraftsDeadline })],
  providers: [DraftsDeadlineScheduler, DraftsDeadlineProcessor],
  exports: [],
})
export class DraftsModule {}
