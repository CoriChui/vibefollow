/**
 * MeteringModule — registers the monthly-usage queue, scheduler, processor,
 * service, and controller.
 *
 * BullMQ queue: QueueName.MonthlyUsage
 * The scheduler enqueues a repeatable nightly job; the processor handles it.
 *
 * Imports:
 *  - BullModule.registerQueue: provides @InjectQueue(MonthlyUsage) for the scheduler.
 *  - PrismaModule: provides PrismaService for the service and processor.
 *  - ProjectsModule: exports ProjectsService (used by the controller for ownership checks).
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { MonthlyUsageService } from './monthly-usage.service.js';
import { MonthlyUsageScheduler } from './monthly-usage.scheduler.js';
import { MonthlyUsageProcessor } from './monthly-usage.processor.js';
import { MonthlyUsageController } from './monthly-usage.controller.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QueueName.MonthlyUsage }),
    PrismaModule,
    ProjectsModule,
  ],
  controllers: [MonthlyUsageController],
  providers: [MonthlyUsageService, MonthlyUsageScheduler, MonthlyUsageProcessor],
  exports: [MonthlyUsageService],
})
export class MeteringModule {}
