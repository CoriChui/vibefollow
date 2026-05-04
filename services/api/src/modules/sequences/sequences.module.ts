/**
 * SequencesModule
 *
 * Provides:
 *   - SequencesService: CRUD + lifecycle (activate/pause/resume).
 *   - SequenceEnrollmentService: enroll + reEnroll with BR-1 enforcement.
 *   - SequenceTickProcessor: BullMQ worker (concurrency=1) that processes due enrollments.
 *   - SequenceTickScheduler: registers every-5-min UTC repeatable job.
 *   - SequencesController: REST endpoints at /api/projects/:id/sequences.
 *
 * Imports:
 *   - ProjectsModule: for ownership checks (getOwned).
 *   - AiEngineModule: exports DraftOrchestrator bound to AI_ENGINE_DRAFT_ORCHESTRATOR token.
 *   - BullModule.registerQueue(SequenceTick): consumed by processor + scheduler.
 *   - AgentActionWriter: provided locally (not exported from ChatModule).
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ProjectsModule } from '../projects/projects.module.js';
import { AiEngineModule } from '../ai-engine/index.js';
import { AgentActionWriter } from '../chat/agent-action-writer.service.js';
import { QueueName } from '../../queues/queue-names.js';
import { SequencesController } from './sequences.controller.js';
import { SequencesService } from './sequences.service.js';
import { SequenceEnrollmentService } from './sequence-enrollment.service.js';
import { SequenceTickProcessor } from './sequence-tick.processor.js';
import { SequenceTickScheduler } from './sequence-tick.scheduler.js';

@Module({
  imports: [
    ProjectsModule,
    AiEngineModule,
    BullModule.registerQueue({ name: QueueName.SequenceTick }),
  ],
  controllers: [SequencesController],
  providers: [
    SequencesService,
    SequenceEnrollmentService,
    SequenceTickProcessor,
    SequenceTickScheduler,
    AgentActionWriter,
  ],
  exports: [SequencesService, SequenceEnrollmentService],
})
export class SequencesModule {}
