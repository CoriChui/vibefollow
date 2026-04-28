import { Module } from '@nestjs/common';
import { SuppressionModule } from '../suppression/suppression.module.js';
import { UnsubscribeController } from './unsubscribe.controller.js';
import { UnsubscribeTokenService } from './unsubscribe-token.service.js';

@Module({
  imports: [
    // SuppressionModule exports SuppressionService, which the controller
    // uses to insert the permanent suppression row on one-click unsubscribe.
    SuppressionModule,
  ],
  controllers: [UnsubscribeController],
  providers: [UnsubscribeTokenService],
  // Export UnsubscribeTokenService so Task E (SendOrchestrator) can inject it
  // for buildUnsubscribeUrl() without re-declaring the provider.
  exports: [UnsubscribeTokenService],
})
export class UnsubscribeModule {}
