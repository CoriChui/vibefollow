/**
 * DraftsModule — owns the drafts-deadline cron processor, scheduler, and
 * founder-action controller/service for the draft queue.
 *
 * Scope (task 2 — cron):
 *   - DraftsDeadlineScheduler: registers the per-minute BullMQ repeatable job.
 *   - DraftsDeadlineProcessor: processes due drafts on each tick.
 *
 * Scope (task 3 — founder actions, added here):
 *   - DraftsListController: GET /projects/:projectId/drafts (paginated list).
 *   - DraftsController: POST/PATCH /drafts/:id/* (approve/edit/postpone/skip).
 *   - DraftActionsService: business logic for the four founder actions.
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
import { ClockService } from '../../common/clock/clock.service.js';
import { QueueName } from '../../queues/queue-names.js';
import { DraftsDeadlineScheduler } from './drafts-deadline.scheduler.js';
import { DraftsDeadlineProcessor } from './drafts-deadline.processor.js';
import { DraftActionsService } from './drafts.service.js';
import { DraftsController, DraftsListController } from './drafts.controller.js';
import { CohortActionsService } from './cohort-actions.service.js';
import { CohortActionsController } from './cohort-actions.controller.js';
import { ClusterActionsService } from './cluster-actions.service.js';
import { ClusterActionsController } from './cluster-actions.controller.js';
import { EmailSendingModule } from '../email-sending/email-sending.module.js';
import { EmailDomainsModule } from '../email-domains/email-domains.module.js';

@Module({
  imports: [
    PrismaModule,
    BullModule.registerQueue({ name: QueueName.DraftsDeadline }),
    // EmailSendingModule exports SendOrchestrator — injected into DraftsDeadlineProcessor.
    // EmailSendingModule does NOT reverse-import DraftsModule (no circular dep).
    EmailSendingModule,
    // EmailDomainsModule exports EmailDomainService — used by DraftsDeadlineProcessor
    // for the DKIM gate: autopilot drafts only fire on DKIM-verified domains.
    EmailDomainsModule,
  ],
  providers: [
    ClockService,
    DraftsDeadlineScheduler,
    DraftsDeadlineProcessor,
    DraftActionsService,
    CohortActionsService,
    ClusterActionsService,
  ],
  controllers: [
    DraftsListController,
    DraftsController,
    CohortActionsController,
    ClusterActionsController,
  ],
  exports: [DraftActionsService, CohortActionsService, ClockService],
})
export class DraftsModule {}
