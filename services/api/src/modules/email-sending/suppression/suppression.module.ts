import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../database/prisma.module.js';
import { DeliverabilityThresholdService } from './deliverability-threshold.service.js';
import { SuppressionRepository } from './suppression.repository.js';
import { SuppressionService } from './suppression.service.js';
import { WebhooksController } from './webhooks.controller.js';

@Module({
  imports: [PrismaModule],
  providers: [SuppressionRepository, SuppressionService, DeliverabilityThresholdService],
  controllers: [WebhooksController],
  exports: [SuppressionService, DeliverabilityThresholdService],
})
export class SuppressionModule {}
