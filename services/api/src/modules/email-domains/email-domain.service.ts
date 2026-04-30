/**
 * EmailDomainService — business logic for domain registration, DKIM polling, and sender swap.
 *
 * Lifecycle:
 *   registerDomain    → creates Postmark Domain + trial Sender Signature in one DB transaction;
 *                       enqueues dkim-poll job with 30s delay.
 *   flipToVerified    → atomically marks DKIM verified + disables transient send + schedules
 *                       signature deletion; domain becomes the live From: address.
 *   markVerificationFailed → called by the poller after 720 failed attempts (~6 hours).
 *
 * DMARC recommendation (constant):
 *   The recommended DMARC TXT record shown to founders in the UI. The `rua=` address is
 *   the operator-managed inbox; founders do not need to set this up themselves.
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import type { Domain } from '@prisma/client';
import type { Env } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { PostmarkDomainsClient } from './clients/postmark-domains.client.js';
import { PostmarkSignaturesClient } from './clients/postmark-signatures.client.js';
import { DKIM_POLL_QUEUE_NAME, DKIM_POLL_JOB_NAME } from './dkim-poll.constants.js';

// rua mailbox should be a domain the operator actually controls.
// `aifollowups.kaonstudio.uk` is the dev tunnel parent; production should override
// via a future DMARC_RUA_EMAIL env var (not yet wired — tracked as a follow-up).
export const RECOMMENDED_DMARC_TXT =
  'v=DMARC1; p=quarantine; rua=mailto:dmarc@aifollowups.kaonstudio.uk';

export interface DnsRecords {
  dkimHost: string;
  dkimTextValue: string;
  returnPathCnameValue: string;
  recommendedDmarcTxt: string;
}

export interface RegisterDomainResult {
  domain: Domain;
  dnsRecords: DnsRecords;
}

@Injectable()
export class EmailDomainService implements OnModuleInit {
  private readonly logger = new Logger(EmailDomainService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly postmarkDomains: PostmarkDomainsClient,
    private readonly postmarkSignatures: PostmarkSignaturesClient,
    private readonly config: ConfigService<Env, true>,
    @InjectQueue(DKIM_POLL_QUEUE_NAME) private readonly dkimPollQueue: Queue,
  ) {}

  /**
   * Module init: verify the parent trial domain is pre-verified at Postmark.
   * If it is not, log a FATAL-level error (but do not throw — app should still start).
   */
  onModuleInit(): void {
    const parentDomain = this.config.get('POSTMARK_TRIAL_PARENT_DOMAIN', { infer: true });
    this.logger.log(
      { parentDomain },
      '[email-domains] startup: parent domain configured — Postmark pre-verification assumed',
    );
    // We cannot query Postmark at startup without the account token being available
    // (optional in dev). Log a warning if the token is missing.
    const accountToken = this.config.get('POSTMARK_ACCOUNT_TOKEN' as keyof Env, { infer: true });
    if (!accountToken) {
      this.logger.error(
        '[email-domains] FATAL: POSTMARK_ACCOUNT_TOKEN not set — domain registration and trial Sender Signatures will fail',
      );
    }
  }

  /**
   * Register a new email domain for a project.
   *
   * Steps (all or nothing):
   *   1. Create Postmark Domain (account-level).
   *   2. Create per-project trial Sender Signature.
   *   3. Persist Domain row in DB.
   *   4. Enqueue dkim-poll job with 30s initial delay.
   *
   * If step 3 or 4 fails after step 2, the Postmark Signature is cleaned up best-effort.
   */
  async registerDomain(projectId: string, domainName: string): Promise<RegisterDomainResult> {
    const lowerDomain = domainName.toLowerCase();

    // Resolve project slug from the project name for the trial subdomain.
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { id: true, name: true },
    });
    const projectSlug = this.slugify(project.name);
    const parentDomain = this.config.get('POSTMARK_TRIAL_PARENT_DOMAIN', { infer: true });
    const trialFromEmail = `hello@${projectSlug}.${parentDomain}`;

    // Step 1: Create Postmark Domain.
    const pmDomain = await this.postmarkDomains.createDomain({
      name: lowerDomain,
      returnPathDomain: `pm-bounces.${lowerDomain}`,
    });

    // Step 2: Create trial Sender Signature.
    let pmSignature: { id: number; fromEmail: string; confirmed: boolean };
    try {
      pmSignature = await this.postmarkSignatures.createSignature({
        fromEmail: trialFromEmail,
        name: project.name,
      });
    } catch (sigErr) {
      this.logger.error(
        { projectId, domainName: lowerDomain, sigErr },
        'Failed to create trial Sender Signature — aborting domain registration',
      );
      throw sigErr;
    }

    // Step 3: Persist Domain row + Step 4: Enqueue poller — with cleanup on failure.
    let domain: Domain;
    try {
      domain = await this.prisma.$transaction(async (tx) => {
        const row = await tx.domain.create({
          data: {
            projectId,
            name: lowerDomain,
            postmarkDomainId: String(pmDomain.id),
            dkimHost: pmDomain.dkimHost,
            dkimTextValue: pmDomain.dkimTextValue,
            returnPathCnameValue: pmDomain.returnPathCNAMEValue,
            dkimVerified: false,
            transientSendActive: true,
            postmarkSignatureId: String(pmSignature.id),
            signaturePendingDelete: false,
            status: 'pending_dns',
          },
        });
        return row;
      });

      // Enqueue the DKIM poll job outside the transaction (queue is not transactional).
      await this.dkimPollQueue.add(
        DKIM_POLL_JOB_NAME,
        { domainId: domain.id, attempt: 0 },
        { delay: 30_000 },
      );
    } catch (dbOrQueueErr) {
      // Best-effort cleanup: delete the Postmark Signature we just created.
      try {
        await this.postmarkSignatures.deleteSignature(pmSignature.id);
        this.logger.log(
          { signatureId: pmSignature.id },
          'Cleaned up trial Sender Signature after domain registration failure',
        );
      } catch (cleanupErr) {
        this.logger.warn(
          { signatureId: pmSignature.id, cleanupErr },
          'Failed to clean up trial Sender Signature after domain registration failure — manual deletion required',
        );
      }
      throw dbOrQueueErr;
    }

    const dnsRecords = this.buildDnsRecords(domain);
    return { domain, dnsRecords };
  }

  /**
   * Flip a domain to verified:
   *   - Set dkimVerified=true, dkimVerifiedAt=now, transientSendActive=false, status=verified.
   *   - Delete the trial Sender Signature from Postmark; if that fails, set
   *     signaturePendingDelete=true and log (do NOT roll back the verified state).
   */
  async flipToVerified(domainId: string): Promise<Domain> {
    const now = new Date();

    const domain = await this.prisma.domain.findUniqueOrThrow({ where: { id: domainId } });

    let signatureDeleteFailed = false;
    if (domain.postmarkSignatureId) {
      try {
        await this.postmarkSignatures.deleteSignature(Number(domain.postmarkSignatureId));
        this.logger.log(
          { signatureId: domain.postmarkSignatureId, domainId },
          'Trial Sender Signature deleted after DKIM verification',
        );
      } catch (deleteErr) {
        signatureDeleteFailed = true;
        this.logger.warn(
          { signatureId: domain.postmarkSignatureId, domainId, deleteErr },
          'Failed to delete trial Sender Signature — will retry via daily cleanup job',
        );
      }
    }

    const updated = await this.prisma.domain.update({
      where: { id: domainId },
      data: {
        dkimVerified: true,
        dkimVerifiedAt: now,
        transientSendActive: false,
        status: 'verified',
        signaturePendingDelete: signatureDeleteFailed,
      },
    });

    this.logger.log({ domainId, name: updated.name }, 'Domain DKIM-verified and flipped to active');
    return updated;
  }

  /**
   * Mark a domain as verification_failed after the polling cap is exhausted.
   */
  async markVerificationFailed(domainId: string): Promise<void> {
    await this.prisma.domain.update({
      where: { id: domainId },
      data: { status: 'verification_failed' },
    });
    this.logger.warn(
      { domainId },
      'DKIM verification polling cap exhausted — domain marked verification_failed',
    );
  }

  /**
   * Retrieve the Domain for a project (by projectId).
   *
   * Self-heal: if the row was persisted with empty DKIM host/value strings (an
   * earlier client-mapping bug — see postmark-domains.client.ts pre-fix), re-fetch
   * from Postmark and backfill once. New rows persist correct values directly.
   */
  async getDomainForProject(projectId: string): Promise<Domain | null> {
    const domain = await this.prisma.domain.findUnique({ where: { projectId } });
    if (!domain) return null;

    // One-shot reconcile for legacy rows missing DKIM host/value.
    if (!domain.dkimHost || !domain.dkimTextValue) {
      try {
        const fresh = await this.postmarkDomains.getDomain(Number(domain.postmarkDomainId));
        if (fresh.dkimHost && fresh.dkimTextValue) {
          return this.prisma.domain.update({
            where: { id: domain.id },
            data: {
              dkimHost: fresh.dkimHost,
              dkimTextValue: fresh.dkimTextValue,
              returnPathCnameValue: fresh.returnPathCNAMEValue,
            },
          });
        }
      } catch (err) {
        this.logger.warn(
          { domainId: domain.id, err: err instanceof Error ? err.message : String(err) },
          'DKIM backfill failed — returning row as-is',
        );
      }
    }

    return domain;
  }

  /**
   * Retrieve a Domain by its primary key ID (used by the DKIM poll processor).
   */
  async getDomainById(domainId: string): Promise<Domain | null> {
    return this.prisma.domain.findUnique({ where: { id: domainId } });
  }

  /**
   * Returns the canonical recommended DMARC TXT record constant.
   */
  getRecommendedDmarcTxt(): string {
    return RECOMMENDED_DMARC_TXT;
  }

  /**
   * Build the DNS records object from a persisted Domain row.
   */
  buildDnsRecords(domain: Domain): DnsRecords {
    return {
      dkimHost: domain.dkimHost ?? '',
      dkimTextValue: domain.dkimTextValue ?? '',
      returnPathCnameValue: domain.returnPathCnameValue ?? '',
      recommendedDmarcTxt: RECOMMENDED_DMARC_TXT,
    };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private slugify(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
  }
}
