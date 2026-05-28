/**
 * EmailDomainService — business logic for domain registration, DKIM polling, and sender swap.
 *
 * Lifecycle:
 *   registerDomain    → creates Postmark Domain in DB; enqueues dkim-poll job with 30s delay.
 *                       No per-project Sender Signature is created — trial-period sending uses
 *                       the pre-verified parent domain with plus-addressing (feature 09).
 *   flipToVerified    → atomically marks DKIM verified + disables transient send; domain
 *                       becomes the live From: address.
 *   markVerificationFailed → called by the poller after 720 failed attempts (~6 hours).
 *
 * DMARC recommendation (constant):
 *   The recommended DMARC TXT record shown to founders in the UI. The `rua=` address is
 *   the operator-managed inbox; founders do not need to set this up themselves.
 */

import { promises as dnsPromises } from 'node:dns';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import type { Domain } from '@prisma/client';
import type { Env } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { PostmarkDomainsClient, type DomainRecord } from './clients/postmark-domains.client.js';
import { DKIM_POLL_QUEUE_NAME, DKIM_POLL_JOB_NAME } from './dkim-poll.constants.js';
import { DomainVerifiedNotifierService } from './domain-verified-notifier.service.js';

/**
 * Build the DMARC TXT record we recommend a founder paste into their DNS.
 * The `rua` mailbox is now env-driven via `DMARC_RUA_EMAIL` (default
 * `dmarc@vibefollow.com`) so production hands out a Vibefollow address
 * out of the box; dev overrides via the per-env .env. Previously this was
 * a hardcoded `dmarc@aifollowups.kaonstudio.uk` that leaked the dev tunnel
 * address to production customers — wired to env on 2026-05-28.
 *
 * The exported `RECOMMENDED_DMARC_TXT` constant is kept as a fallback
 * (default `dmarc@vibefollow.com`) for any caller that imports it without
 * a ConfigService, but every production path inside this service uses the
 * env-derived `getRecommendedDmarcTxt(config)` instead.
 */
export function buildRecommendedDmarcTxt(ruaEmail: string): string {
  return `v=DMARC1; p=quarantine; rua=mailto:${ruaEmail}`;
}
export const RECOMMENDED_DMARC_TXT = buildRecommendedDmarcTxt('dmarc@vibefollow.com');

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
    private readonly config: ConfigService<Env, true>,
    @InjectQueue(DKIM_POLL_QUEUE_NAME) private readonly dkimPollQueue: Queue,
    private readonly domainVerifiedNotifier: DomainVerifiedNotifierService,
  ) {}

  /**
   * Module init: log the configured trial parent domain.
   */
  onModuleInit(): void {
    const parentDomain = this.config.get('EMAIL_TRIAL_PARENT_DOMAIN', { infer: true });
    this.logger.log(
      { parentDomain },
      '[email-domains] startup: trial parent domain configured — plus-addressing in use',
    );
  }

  /**
   * Register a new email domain for a project.
   *
   * Steps (all or nothing):
   *   1. Create Postmark Domain (account-level) to obtain DKIM records.
   *   2. Persist Domain row in DB.
   *   3. Enqueue dkim-poll job with 30s initial delay.
   *
   * No per-project Sender Signature is created. Trial-period sends use the
   * pre-verified parent domain (EMAIL_TRIAL_PARENT_DOMAIN) with plus-addressing
   * for tenant isolation — no Postmark setup required per project.
   */
  async registerDomain(projectId: string, domainName: string): Promise<RegisterDomainResult> {
    const lowerDomain = domainName.toLowerCase();

    // Step 1: Create the domain at Postmark to get DKIM records.
    //
    // Self-heal contract: if Postmark already has this domain (orphan from
    // a deleted local project re-onboarded with the same domain, or a
    // dev-DB wipe like the one on 2026-05-14), look the existing record
    // up by name and reconcile into a fresh local DB row instead of
    // bouncing the founder with "already registered". Postmark account
    // tokens scope the entire namespace to this product's tenant, so an
    // orphan Postmark domain was always ours — no cross-tenant leak risk.
    let pmDomain: DomainRecord;
    try {
      pmDomain = await this.postmarkDomains.createDomain({
        name: lowerDomain,
        returnPathDomain: `pm-bounces.${lowerDomain}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isAlreadyExists = /already exists|already registered|domain.*exists/i.test(message);
      if (!isAlreadyExists) throw err;

      const existing = await this.postmarkDomains.findDomainByName(lowerDomain);
      if (!existing) {
        // Postmark claimed it already exists but our list lookup can't
        // find it. Re-throw so the caller's catch handles it like the
        // pre-self-heal path. Shouldn't happen in practice; keeps the
        // failure mode honest if Postmark's APIs ever disagree with
        // themselves.
        throw err;
      }
      this.logger.log(
        { projectId, domain: lowerDomain, postmarkId: existing.id },
        'Reconciled orphan Postmark domain into local DB',
      );
      pmDomain = existing;
    }

    // Step 2: Persist Domain row + Step 3: Enqueue poller.
    //
    // dkimVerified inherits from Postmark's reported state — in the
    // self-heal path Postmark may already report the domain as verified
    // (founder previously completed DNS), in which case we skip straight
    // to status='verified' and drop the trial-subdomain transient.
    const verified = pmDomain.dkimVerified;
    const domain: Domain = await this.prisma.$transaction(async (tx) => {
      const row = await tx.domain.create({
        data: {
          projectId,
          name: lowerDomain,
          postmarkDomainId: String(pmDomain.id),
          dkimHost: pmDomain.dkimHost,
          dkimTextValue: pmDomain.dkimTextValue,
          returnPathCnameValue: pmDomain.returnPathCNAMEValue,
          dkimVerified: verified,
          dkimVerifiedAt: verified ? new Date() : null,
          transientSendActive: !verified,
          postmarkSignatureId: null,
          signaturePendingDelete: false,
          status: verified ? 'verified' : 'pending_dns',
        },
      });
      return row;
    });

    // Enqueue the DKIM poll job outside the transaction (queue is not
    // transactional). Skipped when Postmark already reports the domain
    // verified — a poll would just confirm what we know.
    if (!verified) {
      await this.dkimPollQueue.add(
        DKIM_POLL_JOB_NAME,
        { domainId: domain.id, attempt: 0 },
        { delay: 30_000 },
      );
    }

    const dnsRecords = this.buildDnsRecords(domain);
    return { domain, dnsRecords };
  }

  /**
   * Founder-triggered re-check: enqueue an immediate DKIM poll for the
   * project's domain. Used by the "Re-check DNS" button on Settings → Sending
   * so the founder can confirm verification without waiting for the next
   * scheduled poll tick.
   *
   * If the domain is in `verification_failed`, reset status to `pending_dns`
   * first — otherwise the poll processor short-circuits on terminal states
   * and the founder's button click would be a silent no-op. This is the
   * intended escape-hatch path: "I fixed the DNS records, try again."
   */
  async requestRecheck(projectId: string): Promise<{ enqueued: boolean }> {
    const domain = await this.getDomainForProject(projectId);
    if (!domain) {
      return { enqueued: false };
    }
    if (domain.dkimVerified) {
      return { enqueued: false };
    }
    if (domain.status === 'verification_failed') {
      await this.prisma.domain.update({
        where: { id: domain.id },
        data: { status: 'pending_dns' },
      });
    }
    await this.dkimPollQueue.add(
      DKIM_POLL_JOB_NAME,
      { domainId: domain.id, attempt: 0 },
      // No delay — fire on the next worker tick.
    );
    return { enqueued: true };
  }

  /**
   * Flip a domain to verified:
   *   - Set dkimVerified=true, dkimVerifiedAt=now, transientSendActive=false, status=verified.
   *
   * No trial Sender Signature cleanup is needed — per-project signatures are not
   * created anymore (feature 09: plus-addressing on parent domain).
   */
  async flipToVerified(domainId: string): Promise<Domain> {
    const now = new Date();

    // Read the pre-flip state so we can detect FIRST verification. The
    // confirmation email only fires when dkimVerifiedAt was previously
    // null — re-verifications after a revalidate cycle don't spam.
    const priorRow = await this.prisma.domain.findUnique({
      where: { id: domainId },
      select: {
        dkimVerifiedAt: true,
        project: {
          select: {
            name: true,
            founder: { select: { email: true, name: true } },
          },
        },
      },
    });
    const isFirstVerification = priorRow?.dkimVerifiedAt == null;

    const updated = await this.prisma.domain.update({
      where: { id: domainId },
      data: {
        dkimVerified: true,
        dkimVerifiedAt: now,
        transientSendActive: false,
        status: 'verified',
      },
    });

    this.logger.log({ domainId, name: updated.name }, 'Domain DKIM-verified and flipped to active');

    if (isFirstVerification && priorRow?.project) {
      // Fire-and-forget — notifier swallows its own errors, but we still
      // wait for the call so the log line shows in test runs that
      // assert on notifier invocation. The flipToVerified caller doesn't
      // care about the email send result.
      await this.domainVerifiedNotifier.notify({
        founderEmail: priorRow.project.founder.email,
        founderName: priorRow.project.founder.name,
        domainName: updated.name,
        projectName: priorRow.project.name,
      });
    }

    return updated;
  }

  /**
   * Re-validate an already-verified domain. Used on every visit to the
   * post-verify wizard screens so a founder who tore down their DNS records
   * doesn't keep seeing "DNS verified".
   *
   * We lead with a direct public-DNS lookup against the DKIM host rather than
   * trusting Postmark's cached view — Postmark's own resolver caches TXT
   * records for their TTL and won't downgrade a once-verified domain on a
   * single missed lookup. A direct lookup is the only signal that reflects
   * the public-DNS state right now. If the lookup is inconclusive (resolver
   * error / SERVFAIL / other transient) we fall through to Postmark and
   * leave the row unchanged unless Postmark itself reports broken.
   *
   * Flips the row to `pending_dns` (with `transientSendActive=true`) when:
   *   - the DKIM host returns NXDOMAIN / NODATA, or
   *   - the DKIM host resolves but the published public key no longer matches
   *     what we stored at first-verify, or
   *   - DNS is inconclusive AND Postmark independently reports broken.
   *
   * No-ops on missing domain, on already-unverified rows, and on transient
   * resolver/Postmark failures.
   */
  async revalidateDkim(projectId: string): Promise<{ stillVerified: boolean }> {
    const domain = await this.getDomainForProject(projectId);
    if (!domain || !domain.postmarkDomainId) {
      return { stillVerified: false };
    }
    if (!domain.dkimVerified) {
      return { stillVerified: false };
    }

    // dkimHost / dkimTextValue are nullable in the schema (legacy rows from
    // the early client-mapping bug — see getDomainForProject self-heal). If
    // either is missing we can't do a direct lookup; fall through to Postmark.
    const dnsState =
      domain.dkimHost && domain.dkimTextValue
        ? await this.lookupDkimRecord(domain.dkimHost, domain.dkimTextValue)
        : ('unknown' as const);

    if (dnsState === 'live') {
      return { stillVerified: true };
    }

    if (dnsState === 'absent') {
      await this.flipBackToPendingDns(domain, 'public DNS reports DKIM record absent or changed');
      return { stillVerified: false };
    }

    // DNS resolver inconclusive (timeout, SERVFAIL, etc.) — fall through to
    // Postmark. Mirrors the dkim-poll processor's verify+get pattern.
    const pmDomainId = Number(domain.postmarkDomainId);
    try {
      await this.postmarkDomains.verifyDkim(pmDomainId);
    } catch (err) {
      this.logger.warn(
        { projectId, domainId: domain.id, err: err instanceof Error ? err.message : String(err) },
        'revalidateDkim: verifyDkim threw — falling through to getDomain',
      );
    }

    let postmarkVerified: boolean;
    try {
      const fresh = await this.postmarkDomains.getDomain(pmDomainId);
      postmarkVerified = fresh.dkimVerified;
    } catch (err) {
      this.logger.warn(
        { projectId, domainId: domain.id, err: err instanceof Error ? err.message : String(err) },
        'revalidateDkim: getDomain threw — leaving local state unchanged',
      );
      return { stillVerified: true };
    }

    if (postmarkVerified) {
      return { stillVerified: true };
    }

    await this.flipBackToPendingDns(domain, 'Postmark reports DKIM no longer verifies');
    return { stillVerified: false };
  }

  /**
   * Direct DNS lookup against the project's DKIM host. The DKIM TXT value
   * contains a `p=<base64-public-key>` substring; we extract it from the
   * stored value (set at first-verify) and check whether any TXT record at
   * the host contains the same public key.
   *
   *   'live'    → record present and public key matches what we stored.
   *   'absent'  → NXDOMAIN, NODATA, or the host resolved but no record carries
   *               the expected public key (founder rotated keys or removed them).
   *   'unknown' → resolver error we cannot interpret (transient — caller must
   *               not downgrade on this signal alone).
   */
  private async lookupDkimRecord(
    dkimHost: string,
    expectedTextValue: string,
  ): Promise<'live' | 'absent' | 'unknown'> {
    const pMatch = expectedTextValue.match(/p=([A-Za-z0-9+/=]+)/);
    if (!pMatch) {
      // Stored TXT value lacks a p= key — we cannot meaningfully compare.
      // Treat as inconclusive rather than guessing.
      return 'unknown';
    }
    const expectedPubKey = pMatch[1];

    let records: string[][];
    try {
      records = await dnsPromises.resolveTxt(dkimHost);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // ENOTFOUND === NXDOMAIN, ENODATA === record type doesn't exist at host.
      // Both are definitive negatives — the founder removed the record.
      if (code === 'ENOTFOUND' || code === 'ENODATA') {
        return 'absent';
      }
      return 'unknown';
    }

    for (const chunks of records) {
      // Postmark splits long TXT values into 255-char chunks; resolveTxt
      // returns each chunk separately. Join before substring-matching.
      if (chunks.join('').includes(expectedPubKey)) {
        return 'live';
      }
    }
    return 'absent';
  }

  private async flipBackToPendingDns(domain: Domain, reason: string): Promise<void> {
    await this.prisma.domain.update({
      where: { id: domain.id },
      data: {
        dkimVerified: false,
        dkimVerifiedAt: null,
        status: 'pending_dns',
        transientSendActive: true,
      },
    });
    this.logger.warn(
      { domainId: domain.id, projectId: domain.projectId, name: domain.name, reason },
      'revalidateDkim: flipped domain back to pending_dns',
    );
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
   * Returns the recommended DMARC TXT record for this environment.
   * The `rua=` address flows from `DMARC_RUA_EMAIL` (Zod default
   * `dmarc@vibefollow.com`); dev overrides via .env.
   */
  getRecommendedDmarcTxt(): string {
    const ruaEmail = this.config.get('DMARC_RUA_EMAIL', { infer: true });
    return buildRecommendedDmarcTxt(ruaEmail ?? 'dmarc@vibefollow.com');
  }

  /**
   * Build the DNS records object from a persisted Domain row.
   */
  buildDnsRecords(domain: Domain): DnsRecords {
    return {
      dkimHost: domain.dkimHost ?? '',
      dkimTextValue: domain.dkimTextValue ?? '',
      returnPathCnameValue: domain.returnPathCnameValue ?? '',
      recommendedDmarcTxt: this.getRecommendedDmarcTxt(),
    };
  }
}
