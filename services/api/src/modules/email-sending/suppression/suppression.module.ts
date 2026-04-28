import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../database/prisma.module.js';
import { SuppressionRepository } from './suppression.repository.js';
import { SuppressionService } from './suppression.service.js';
import { WebhooksController } from './webhooks.controller.js';

@Module({
  imports: [PrismaModule],
  providers: [SuppressionRepository, SuppressionService],
  controllers: [WebhooksController],
  exports: [SuppressionService],
})
export class SuppressionModule {}
