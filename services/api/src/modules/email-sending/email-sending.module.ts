/**
 * EmailSendingModule — parent module for the complete email send pipeline.
 *
 * Sub-modules:
 *  - SuppressionModule  (Task C): SuppressionService + WebhooksController
 *  - UnsubscribeModule  (Task D): UnsubscribeTokenService + UnsubscribeController
 *  - CryptoModule       (Task A): CryptoService for SMTP credential decryption
 *
 * These sub-modules are imported here and re-exported so that AppModule only
 * needs to register EmailSendingModule (removing the direct SuppressionModule
 * and UnsubscribeModule registrations from AppModule).
 *
 * Providers:
 *  - PostmarkEmailSender       — global fallback SMTP sender via Postmark
 *  - EMAIL_SENDER (symbol)     — DI token bound to PostmarkEmailSender
 *  - SmtpTransportBuilder      — builds per-project Nodemailer transports
 *  - EmailRendererService      — assembles email body + RFC 8058 headers
 *  - EmailSendLogRepository    — thin Prisma wrapper for EmailSendLog
 *  - SendOrchestrator          — the single funnel for all outbound sends
 *
 * Exports:
 *  - SendOrchestrator (so DraftsModule can inject it into DraftsDeadlineProcessor)
 *  - SuppressionModule + UnsubscribeModule (re-exported to app scope)
 */

import { Module } from '@nestjs/common';
import { CryptoModule } from '../../common/crypto/crypto.module.js';
import { SuppressionModule } from './suppression/suppression.module.js';
import { UnsubscribeModule } from './unsubscribe/unsubscribe.module.js';
import { PostmarkEmailSender } from './postmark-email-sender.js';
import { EMAIL_SENDER } from './email-sender.port.js';
import { SmtpTransportBuilder } from './smtp-transport-builder.js';
import { EmailRendererService } from './email-renderer.service.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { SendOrchestrator } from './send-orchestrator.service.js';
import { TestEmailController } from './test-email.controller.js';

@Module({
  imports: [CryptoModule, SuppressionModule, UnsubscribeModule],
  providers: [
    PostmarkEmailSender,
    {
      provide: EMAIL_SENDER,
      useExisting: PostmarkEmailSender,
    },
    SmtpTransportBuilder,
    EmailRendererService,
    EmailSendLogRepository,
    SendOrchestrator,
  ],
  controllers: [TestEmailController],
  exports: [SendOrchestrator, SuppressionModule, UnsubscribeModule],
})
export class EmailSendingModule {}
