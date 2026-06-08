/**
 * StripeConnectorModule
 *
 * Provides:
 *   - StripeConnectionService: connect/getClient/getStatus/disconnect/markRevoked
 *   - StripeConnectionController: REST endpoints for the founder-facing connection UI
 *   - StripeImportController: POST backfill endpoint
 *   - StripeImportProcessor: BullMQ worker that paginates Stripe + writes via IngestService
 *
 * Imports:
 *   - CryptoModule: AES-256-GCM encryption of the Stripe restricted key
 *   - ProjectsModule: ownership guard via ProjectsService.getOwned
 *   - PrismaModule: database access
 *   - IngestModule: IngestService.applyUserUpsert / applyEventCreate
 *   - BullModule (StripeImport queue): processor registration + controller injection
 *
 * Exports:
 *   - StripeConnectionService — may be consumed by other modules
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { CryptoModule } from '../../common/crypto/crypto.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { PrismaModule } from '../../database/prisma.module.js';
import { IngestModule } from '../ingest/ingest.module.js';
import { QueueName } from '../../queues/queue-names.js';
import {
  StripeConnectionService,
  STRIPE_CLIENT_FACTORY,
  createStripeClient,
} from './stripe-connection.service.js';
import { StripeConnectionController } from './stripe-connection.controller.js';
import { StripeImportController } from './stripe-import.controller.js';
import { StripeImportProcessor } from './stripe-import.processor.js';

@Module({
  imports: [
    CryptoModule,
    ProjectsModule,
    PrismaModule,
    IngestModule,
    BullModule.registerQueue({ name: QueueName.StripeImport }),
  ],
  controllers: [StripeConnectionController, StripeImportController],
  providers: [
    {
      provide: STRIPE_CLIENT_FACTORY,
      useValue: createStripeClient,
    },
    StripeConnectionService,
    StripeImportProcessor,
  ],
  exports: [StripeConnectionService],
})
export class StripeConnectorModule {}
