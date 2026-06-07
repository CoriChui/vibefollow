/**
 * StripeConnectorModule
 *
 * Provides:
 *   - StripeConnectionService: connect/getClient/getStatus/disconnect/markRevoked
 *   - StripeConnectionController: REST endpoints for the founder-facing connection UI
 *
 * Imports:
 *   - CryptoModule: AES-256-GCM encryption of the Stripe restricted key
 *   - ProjectsModule: ownership guard via ProjectsService.getOwned
 *   - PrismaModule: database access
 *
 * Exports:
 *   - StripeConnectionService — consumed by StripeImportProcessor (Task 4)
 */

import { Module } from '@nestjs/common';
import { CryptoModule } from '../../common/crypto/crypto.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { PrismaModule } from '../../database/prisma.module.js';
import {
  StripeConnectionService,
  STRIPE_CLIENT_FACTORY,
  createStripeClient,
} from './stripe-connection.service.js';
import { StripeConnectionController } from './stripe-connection.controller.js';

@Module({
  imports: [CryptoModule, ProjectsModule, PrismaModule],
  controllers: [StripeConnectionController],
  providers: [
    {
      provide: STRIPE_CLIENT_FACTORY,
      useValue: createStripeClient,
    },
    StripeConnectionService,
  ],
  exports: [StripeConnectionService],
})
export class StripeConnectorModule {}
