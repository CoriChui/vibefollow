/**
 * WebhooksModule
 *
 * Provides:
 *   - WebhookEndpointService: CRUD + delivery views for customer-configured endpoints.
 *   - WebhookEmitter: the public surface lifecycle code calls to fan out an event.
 *   - WebhookEmissionProcessor: BullMQ worker that signs + POSTs each delivery.
 *   - WebhookSigner: HMAC-SHA256 stamper for the X-Vibefollow-Signature header.
 *   - WebhooksController: REST endpoints at /api/projects/:projectId/webhook-endpoints.
 *
 * Imports:
 *   - CryptoModule: encrypts/decrypts signing secrets (AES-256-GCM).
 *   - ProjectsModule: ownership checks via ProjectsService.getOwned.
 *   - BullModule.registerQueue(WebhookEmission): consumed by processor + emitter.
 *
 * Exports:
 *   - WebhookEmitter — so lifecycle modules (email open tracker, click tracker,
 *     Postmark inbound, one-click unsubscribe) can dispatch events. Wiring those
 *     sources is a SEPARATE task — this module ships the emission capability
 *     only.
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { CryptoModule } from '../../common/crypto/crypto.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { WebhooksController } from './webhooks.controller.js';
import { WebhookEndpointService } from './webhook-endpoint.service.js';
import { WebhookEmitter } from './webhook-emitter.service.js';
import { WebhookEmissionProcessor } from './webhook-emission.processor.js';
import { WebhookSigner } from './webhook-signer.service.js';
import { WEBHOOK_EMISSION_QUEUE_NAME } from './webhooks.constants.js';

@Module({
  imports: [
    CryptoModule,
    ProjectsModule,
    BullModule.registerQueue({ name: WEBHOOK_EMISSION_QUEUE_NAME }),
  ],
  controllers: [WebhooksController],
  providers: [WebhookSigner, WebhookEmitter, WebhookEmissionProcessor, WebhookEndpointService],
  exports: [WebhookEmitter],
})
export class WebhooksModule {}
