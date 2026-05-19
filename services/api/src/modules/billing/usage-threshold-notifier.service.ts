/**
 * Usage-threshold notifier — sends a single email per (founder, threshold,
 * calendar month) when the founder's pooled active-nurtured-user count
 * crosses 80%, 100%, or 110% of their plan cap.
 *
 * Crossing semantics:
 *   - We send the *highest* unsent threshold the founder has crossed in
 *     the current calendar month. A founder who jumps from 70% → 105%
 *     overnight gets ONE email (the 100% one), not two — the lower
 *     threshold is implicitly subsumed.
 *   - Idempotency is enforced by the UNIQUE constraint on
 *     `billing_notifications(founder_id, threshold, year_month)`.
 *
 * Cap semantics:
 *   - Read from PLAN_LIMITS[founder.plan].activeNurturedUsers.
 *   - Founders on plans with infinite cap (enterprise) or no cap (trial
 *     who never converted) are skipped.
 *
 * Email transport:
 *   - Uses PostmarkApiClient directly with EMAIL_FROM_FALLBACK as the
 *     from address. This bypasses the per-project Domain logic since
 *     usage alerts are us → founder, not founder → end-user.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { PLAN_LIMITS, type Plan } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { PostmarkApiClient } from '../email-domains/clients/postmark-api.client.js';

/** Ordered ascending so we can find the highest crossed below percent. */
export const USAGE_THRESHOLDS = [80, 100, 110] as const;
export type UsageThreshold = (typeof USAGE_THRESHOLDS)[number];

export interface ThresholdEvalInput {
  founderId: string;
  founderEmail: string;
  founderName: string | null;
  plan: Plan;
  /** Pooled active-nurtured-users across founder's projects this month. */
  pooledUsers: number;
  /** "YYYY-MM" string matching MonthlyUsage.yearMonth. */
  yearMonth: string;
}

@Injectable()
export class UsageThresholdNotifierService {
  private readonly logger = new Logger(UsageThresholdNotifierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly postmark: PostmarkApiClient,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Evaluates the founder's pooled usage and sends at most one email
   * (the highest threshold crossed-but-not-yet-sent for this yearMonth).
   * Returns the threshold sent, or null if nothing to do.
   */
  async notifyIfCrossed(input: ThresholdEvalInput): Promise<UsageThreshold | null> {
    const limits = PLAN_LIMITS[input.plan];
    if (!Number.isFinite(limits.activeNurturedUsers) || limits.activeNurturedUsers <= 0) {
      return null;
    }
    const percent = (input.pooledUsers / limits.activeNurturedUsers) * 100;

    // Find the highest threshold crossed
    const crossed: UsageThreshold[] = USAGE_THRESHOLDS.filter((t) => percent >= t);
    if (crossed.length === 0) return null;
    const highest = crossed[crossed.length - 1];

    // Already sent this threshold this month? UNIQUE constraint guards
    // against duplicates, but we check first to skip the email work.
    const existing = await this.prisma.billingNotification.findUnique({
      where: {
        founderId_threshold_yearMonth: {
          founderId: input.founderId,
          threshold: highest,
          yearMonth: input.yearMonth,
        },
      },
      select: { id: true },
    });
    if (existing) return null;

    const fromAddress = this.config.get('EMAIL_FROM_FALLBACK', { infer: true });
    if (!fromAddress) {
      this.logger.warn(
        { founderId: input.founderId },
        'usage-threshold: EMAIL_FROM_FALLBACK unset; skipping send',
      );
      return null;
    }
    const subject = renderSubject(highest, input.plan, limits.activeNurturedUsers);
    const { html, text } = renderBody({
      founderName: input.founderName ?? input.founderEmail,
      threshold: highest,
      pooledUsers: input.pooledUsers,
      cap: limits.activeNurturedUsers,
      plan: input.plan,
    });

    // Record FIRST so a webhook race can't double-send. If the email
    // call later throws, the row stays — that's the safer side (one
    // missing alert is recoverable; a duplicate spam is not).
    try {
      await this.prisma.billingNotification.create({
        data: {
          founderId: input.founderId,
          threshold: highest,
          yearMonth: input.yearMonth,
        },
      });
    } catch {
      // Concurrent run beat us to it — UNIQUE violation. Treat as success.
      this.logger.log(
        { founderId: input.founderId, threshold: highest, yearMonth: input.yearMonth },
        'usage-threshold: race lost, another worker recorded this notification',
      );
      return null;
    }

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
          founderId: input.founderId,
          billingThreshold: String(highest),
          yearMonth: input.yearMonth,
        },
      });
    } catch (err) {
      this.logger.error(
        { err, founderId: input.founderId, threshold: highest },
        'usage-threshold: postmark send failed; notification row remains to avoid double-send',
      );
      throw err;
    }

    this.logger.log(
      {
        founderId: input.founderId,
        threshold: highest,
        pooledUsers: input.pooledUsers,
        cap: limits.activeNurturedUsers,
        yearMonth: input.yearMonth,
      },
      'usage-threshold email sent',
    );
    return highest;
  }
}

function renderSubject(threshold: UsageThreshold, plan: Plan, cap: number): string {
  if (threshold === 80) {
    return `Heads up — you're at 80% of your ${cap.toLocaleString()}-user ${plan} plan`;
  }
  if (threshold === 100) {
    return `You've hit your ${plan} plan cap — upgrade to keep scaling`;
  }
  return `You're at 110% of your ${plan} plan cap — new users may be paused`;
}

function renderBody(input: {
  founderName: string;
  threshold: UsageThreshold;
  pooledUsers: number;
  cap: number;
  plan: Plan;
}): { html: string; text: string } {
  const greeting = `Hi ${escape(input.founderName.split('@')[0])},`;
  const usage = `${input.pooledUsers.toLocaleString()} / ${input.cap.toLocaleString()} active nurtured users`;
  const planLabel = input.plan[0].toUpperCase() + input.plan.slice(1);

  let body: string;
  if (input.threshold === 80) {
    body =
      `You've reached 80% of your ${planLabel} plan cap this month (${usage}).\n\n` +
      `You're still well within limits — but it's a good moment to check whether ` +
      `upgrading would smooth out the rest of the month.`;
  } else if (input.threshold === 100) {
    body =
      `Your ${planLabel} plan cap is reached this month (${usage}).\n\n` +
      `Existing follow-ups will keep sending, but new-user intake will soft-throttle ` +
      `at 110%. Upgrade now to keep onboarding new users without pause.`;
  } else {
    body =
      `You've crossed 110% of your ${planLabel} cap (${usage}).\n\n` +
      `New users are now being deferred from intake — existing sequences continue. ` +
      `Upgrade your plan to lift the pause immediately.`;
  }

  const cta = `https://vibefollow.com/pricing`;

  const text = `${greeting}\n\n${body}\n\nManage your plan: ${cta}\n\n— Vibefollow\n`;
  const html =
    `<p>${greeting}</p>` +
    `<p>${body.replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>')}</p>` +
    `<p><a href="${cta}">Manage your plan →</a></p>` +
    `<p style="color:#888;font-size:12px">— Vibefollow</p>`;

  return { html, text };
}

function escape(str: string): string {
  return str.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
}
