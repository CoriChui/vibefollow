import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { LifecycleService } from './lifecycle.service.js';
import { LifecycleSweeperProcessor } from './lifecycle-sweeper.processor.js';
import { LifecycleScheduler } from './lifecycle.scheduler.js';

@Module({
  imports: [PrismaModule, BullModule.registerQueue({ name: QueueName.Lifecycle })],
  providers: [LifecycleService, LifecycleSweeperProcessor, LifecycleScheduler],
  exports: [LifecycleService],
})
export class LifecycleModule {}
