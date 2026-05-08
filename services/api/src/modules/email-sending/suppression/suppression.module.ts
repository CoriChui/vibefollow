import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../database/prisma.module.js';
import { DeliverabilityThresholdService } from './deliverability-threshold.service.js';
import { SuppressionRepository } from './suppression.repository.js';
import { SuppressionService } from './suppression.service.js';
import { WebhooksController } from './webhooks.controller.js';
import { EmailSendLogRepository } from '../hallucination-log/email-send-log.repository.js';

@Module({
  imports: [PrismaModule],
  // EmailSendLogRepository is also provided by email-sending.module.ts; we
  // re-provide here (rather than import) because the repo is a stateless
  // Prisma wrapper and a duplicate registration in this small module avoids
  // a circular import with the parent EmailSendingModule.
  providers: [
    SuppressionRepository,
    SuppressionService,
    DeliverabilityThresholdService,
    EmailSendLogRepository,
  ],
  controllers: [WebhooksController],
  exports: [SuppressionService, DeliverabilityThresholdService],
})
export class SuppressionModule {}
