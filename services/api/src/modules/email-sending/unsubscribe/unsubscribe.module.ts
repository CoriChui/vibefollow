import { Module } from '@nestjs/common';
import { SuppressionModule } from '../suppression/suppression.module.js';
import { UnsubscribeController } from './unsubscribe.controller.js';
import { UnsubscribeTokenService } from './unsubscribe-token.service.js';
import { PrismaModule } from '../../../database/prisma.module.js';
import { WebhooksModule } from '../../webhooks/webhooks.module.js';

@Module({
  imports: [
    // SuppressionModule exports SuppressionService, which the controller
    // uses to insert the permanent suppression row on one-click unsubscribe.
    SuppressionModule,
    // PrismaModule provides PrismaService for the TrackedUser lookup that
    // resolves externalUserId for the outbound email.unsubscribed webhook.
    PrismaModule,
    // WebhooksModule exports WebhookEmitter so we can fan out the outbound
    // email.unsubscribed event to customer endpoints after the suppression
    // row is persisted.
    WebhooksModule,
  ],
  controllers: [UnsubscribeController],
  providers: [UnsubscribeTokenService],
  // Export UnsubscribeTokenService so Task E (SendOrchestrator) can inject it
  // for buildUnsubscribeUrl() without re-declaring the provider.
  exports: [UnsubscribeTokenService],
})
export class UnsubscribeModule {}
