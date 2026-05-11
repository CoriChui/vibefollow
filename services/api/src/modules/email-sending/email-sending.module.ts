/**
 * EmailSendingModule — parent module for the complete email send pipeline.
 *
 * Sub-modules:
 *  - SuppressionModule  : SuppressionService + WebhooksController
 *  - UnsubscribeModule  : UnsubscribeTokenService + UnsubscribeController
 *  - EmailDomainsModule : EmailDomainService (Domain lookup for From + MessageStream)
 *
 * Providers:
 *  - PostmarkApiClient         — Postmark HTTP API wrapper (from EmailDomainsModule clients)
 *  - PostmarkEmailSender       — implements EmailSender via PostmarkApiClient
 *  - EMAIL_SENDER (symbol)     — DI token bound to PostmarkEmailSender
 *  - EmailRendererService      — assembles email body + RFC 8058 headers
 *  - EmailSendLogRepository    — thin Prisma wrapper for EmailSendLog
 *  - SendOrchestrator          — the single funnel for all outbound sends
 *
 * Exports:
 *  - SendOrchestrator (so DraftsModule can inject it into DraftsDeadlineProcessor)
 *  - SuppressionModule + UnsubscribeModule (re-exported to app scope)
 */

import { Module } from '@nestjs/common';
import { SuppressionModule } from './suppression/suppression.module.js';
import { UnsubscribeModule } from './unsubscribe/unsubscribe.module.js';
import { EmailDomainsModule } from '../email-domains/email-domains.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { PostmarkApiClient } from '../email-domains/clients/postmark-api.client.js';
import { PostmarkEmailSender } from './postmark-email-sender.js';
import { EMAIL_SENDER } from './email-sender.port.js';
import { EmailRendererService } from './email-renderer.service.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { SendOrchestrator } from './send-orchestrator.service.js';
import { TestEmailController } from './test-email.controller.js';
import { TestEmailService } from './test-email.service.js';

@Module({
  imports: [SuppressionModule, UnsubscribeModule, EmailDomainsModule, TemplatesModule],
  providers: [
    PostmarkApiClient,
    PostmarkEmailSender,
    {
      provide: EMAIL_SENDER,
      useExisting: PostmarkEmailSender,
    },
    EmailRendererService,
    EmailSendLogRepository,
    SendOrchestrator,
    TestEmailService,
  ],
  controllers: [TestEmailController],
  exports: [
    SendOrchestrator,
    TestEmailService,
    SuppressionModule,
    UnsubscribeModule,
    EmailDomainsModule,
    EMAIL_SENDER,
  ],
})
export class EmailSendingModule {}
