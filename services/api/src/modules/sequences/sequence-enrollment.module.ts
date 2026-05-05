/**
 * SequenceEnrollmentModule
 *
 * A narrow module that provides only `SequenceEnrollmentService`. It exists
 * to break the circular dependency between `AiEngineModule` (which now needs
 * to enrol survivors into sequences from the trigger-rules processor) and
 * `SequencesModule` (which already imports `AiEngineModule` to reach
 * `DraftOrchestrator`).
 *
 * Both modules import this lightweight one instead. The full
 * `SequencesModule` still owns CRUD, scheduling, and the tick processor.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { SequenceEnrollmentService } from './sequence-enrollment.service.js';

@Module({
  imports: [PrismaModule],
  providers: [SequenceEnrollmentService],
  exports: [SequenceEnrollmentService],
})
export class SequenceEnrollmentModule {}
