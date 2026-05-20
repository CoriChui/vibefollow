import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { QueueName } from '../../queues/queue-names.js';
import { PostmarkApiClient } from '../email-domains/clients/postmark-api.client.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { UsageThresholdNotifierService } from './usage-threshold-notifier.service.js';
import { UsageThresholdScheduler } from './usage-threshold.scheduler.js';
import { UsageThresholdProcessor } from './usage-threshold.processor.js';
import { PastDueSweepScheduler } from './past-due-sweep.scheduler.js';
import { PastDueSweepProcessor } from './past-due-sweep.processor.js';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    BullModule.registerQueue({ name: QueueName.UsageThreshold }),
    BullModule.registerQueue({ name: QueueName.PastDueSweep }),
  ],
  controllers: [BillingController],
  providers: [
    BillingService,
    // Local PostmarkApiClient instance for founder-scoped system emails
    // (usage threshold alerts). EmailSendingModule has its own instance
    // for per-project autopilot sends; both wrap the same stateless SDK.
    PostmarkApiClient,
    UsageThresholdNotifierService,
    UsageThresholdScheduler,
    UsageThresholdProcessor,
    PastDueSweepScheduler,
    PastDueSweepProcessor,
  ],
  exports: [BillingService],
})
export class BillingModule {}
