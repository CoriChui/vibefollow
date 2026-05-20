/**
 * DomainVerifiedNotifierService — sends a one-time confirmation email to
 * the founder when their sending domain finishes DKIM verification.
 *
 * Why this exists: prior to this, founders configured DNS records, walked
 * away to wait for propagation, and had no clear signal that the domain
 * had become "live" — they had to come back and refresh the dashboard.
 * A single email closes the loop and tells them what to do next.
 *
 * Trigger: called from `EmailDomainService.flipToVerified` only when the
 * domain row had `dkimVerifiedAt = null` before the update. This way
 * idempotent re-flips (e.g. after a revalidate-then-reverify) don't spam.
 *
 * Transport: `PostmarkApiClient` directly with `EMAIL_FROM_FALLBACK`,
 * matching the usage-threshold notifier pattern. NOT the project's
 * autopilot pipeline — that's customer-facing; this is operator→founder.
 *
 * Cost / failure mode: zero LLM cost. Failures are logged + swallowed so
 * a Postmark outage doesn't prevent the domain from actually flipping to
 * verified — the email is a nice-to-have, not a correctness gate.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { PostmarkApiClient } from './clients/postmark-api.client.js';

export interface DomainVerifiedNotifierInput {
  /** Founder email — recipient of the confirmation. */
  founderEmail: string;
  /** Founder name for greeting; falls back to the email local-part. */
  founderName: string | null;
  /** Verified sending domain (e.g. `acme.io`). */
  domainName: string;
  /** Project name used in the email subject + body for context. */
  projectName: string;
}

@Injectable()
export class DomainVerifiedNotifierService {
  private readonly logger = new Logger(DomainVerifiedNotifierService.name);

  constructor(
    private readonly postmark: PostmarkApiClient,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Sends the domain-verified email. Returns true when the email was
   * dispatched, false when the from address isn't configured or Postmark
   * rejected the request — both cases are non-fatal for the caller.
   */
  async notify(input: DomainVerifiedNotifierInput): Promise<boolean> {
    const fromAddress = this.config.get('EMAIL_FROM_FALLBACK', { infer: true });
    if (!fromAddress) {
      this.logger.warn(
        { domainName: input.domainName },
        'domain-verified: EMAIL_FROM_FALLBACK unset; skipping send',
      );
      return false;
    }

    const greetingName = input.founderName?.trim() || input.founderEmail.split('@')[0];
    const subject = `Your domain ${input.domainName} is verified — autopilot is on`;
    const text = renderText({ greetingName, ...input });
    const html = renderHtml({ greetingName, ...input });

    try {
      await this.postmark.sendEmail({
        from: fromAddress,
        to: input.founderEmail,
        subject,
        htmlBody: html,
        textBody: text,
        messageStream: 'outbound',
        trackOpens: false,
        metadata: {
          systemEmail: 'domain_verified',
          domainName: input.domainName,
        },
      });
      this.logger.log(
        { to: input.founderEmail, domainName: input.domainName },
        'domain-verified email dispatched',
      );
      return true;
    } catch (err) {
      this.logger.error(
        { err, to: input.founderEmail, domainName: input.domainName },
        'domain-verified: Postmark send failed; swallowed',
      );
      return false;
    }
  }
}

interface RenderInput extends DomainVerifiedNotifierInput {
  greetingName: string;
}

function renderText(i: RenderInput): string {
  return (
    `Hi ${i.greetingName},\n\n` +
    `${i.domainName} is now DKIM-verified. Autopilot drafts for ${i.projectName} ` +
    `will send from this domain from now on — no more trial-period subdomain.\n\n` +
    `What this means:\n` +
    `  • All future drafts use your domain in the From address\n` +
    `  • DMARC alignment is satisfied, so deliverability stays strong\n` +
    `  • The trial-period .send.vibefollow.com sender is auto-retired\n\n` +
    `Nothing else to do. If you want to double-check, the live dashboard ` +
    `still shows the verified status next to your domain.\n\n` +
    `— Vibefollow`
  );
}

function renderHtml(i: RenderInput): string {
  const safeName = escape(i.greetingName);
  const safeDomain = escape(i.domainName);
  const safeProject = escape(i.projectName);
  return (
    `<p>Hi ${safeName},</p>` +
    `<p><strong>${safeDomain}</strong> is now DKIM-verified. Autopilot drafts for ` +
    `<em>${safeProject}</em> will send from this domain from now on — no more ` +
    `trial-period subdomain.</p>` +
    `<p>What this means:</p>` +
    `<ul>` +
    `<li>All future drafts use your domain in the <code>From</code> address</li>` +
    `<li>DMARC alignment is satisfied, so deliverability stays strong</li>` +
    `<li>The trial-period <code>.send.vibefollow.com</code> sender is auto-retired</li>` +
    `</ul>` +
    `<p>Nothing else to do. If you want to double-check, the live dashboard ` +
    `still shows the verified status next to your domain.</p>` +
    `<p style="color:#888;font-size:12px">— Vibefollow</p>`
  );
}

function escape(s: string): string {
  return s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
}
