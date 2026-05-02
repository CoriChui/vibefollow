/**
 * EmailDomainsModule — domain registration + DKIM verification polling.
 *
 * Providers:
 *   - PostmarkDomainsClient (account-level Postmark Domains API)
 *   - EmailDomainService    (business logic: register, flip, fail)
 *   - DkimPollProcessor     (BullMQ worker; polls Postmark every 30s)
 *
 * PostmarkSignaturesClient removed (feature 09): per-project trial Sender
 * Signatures are no longer created. Trial sending uses the pre-verified parent
 * domain with plus-addressing.
 *
 * Exports:
 *   - EmailDomainService (used by EmailSendingModule → PostmarkEmailSender
 *                         to pick MessageStream and From address)
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { PostmarkDomainsClient } from './clients/postmark-domains.client.js';
import { EmailDomainService } from './email-domain.service.js';
import { EmailDomainController } from './email-domain.controller.js';
import { DkimPollProcessor } from './dkim-poll.processor.js';
import { DKIM_POLL_QUEUE_NAME } from './dkim-poll.constants.js';

@Module({
  imports: [PrismaModule, BullModule.registerQueue({ name: DKIM_POLL_QUEUE_NAME })],
  controllers: [EmailDomainController],
  providers: [PostmarkDomainsClient, EmailDomainService, DkimPollProcessor],
  exports: [EmailDomainService],
})
export class EmailDomainsModule {}
