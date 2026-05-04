/**
 * AudiencesModule
 *
 * Provides:
 *   - AudiencesService: CRUD + DSL compilation + live/cached count helpers.
 *   - AudienceRecountProcessor: BullMQ worker (concurrency=1) that refreshes
 *     cachedCount + cachedAt for stale audience rows.
 *   - AudienceRecountScheduler: registers every-15-min UTC repeatable job.
 *   - AudiencesController: REST endpoints at /api/projects/:id/audiences.
 *
 * Imports:
 *   - TriggerRulesModule: exports DryRunCountService + DSL helpers (reuse for compilePredicate).
 *   - ProjectsModule: exports ProjectsService for ownership check (getOwned).
 *   - BullModule.registerQueue(AudienceRecount): consumed by processor + scheduler.
 *   - AgentActionWriter: provided locally (not exported from ChatModule).
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TriggerRulesModule } from '../trigger-rules/trigger-rules.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';
import { QueueName } from '../../queues/queue-names.js';
import { AudiencesController } from './audiences.controller.js';
import { AudiencesService } from './audiences.service.js';
import { AudienceRecountProcessor } from './audience-recount.processor.js';
import { AudienceRecountScheduler } from './audience-recount.scheduler.js';

@Module({
  imports: [
    TriggerRulesModule,
    ProjectsModule,
    BullModule.registerQueue({ name: QueueName.AudienceRecount }),
  ],
  controllers: [AudiencesController],
  providers: [
    AudiencesService,
    AudienceRecountProcessor,
    AudienceRecountScheduler,
    AgentActionWriter,
  ],
  exports: [AudiencesService],
})
export class AudiencesModule {}
