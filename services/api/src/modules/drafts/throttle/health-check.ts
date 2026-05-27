/**
 * Per-project sender-health check.
 *
 * Reads the trailing 24h slice of `email_send_logs` and computes the
 * project's bounce + complaint rates. Returns a multiplier the
 * deadline-cron applies to its hourly budget — the cron pulls back
 * automatically as the project approaches Postmark's account-review
 * thresholds.
 *
 * Thresholds (chosen to shadow Postmark's published limits with margin
 * so we self-correct before they intervene):
 *
 *   Postmark caps: bounce > 10%, complaint > 0.1% → account suspended.
 *
 *   Healthy   (bounce ≤ 5%,  complaint ≤ 0.05%): multiplier = 1.0
 *   Warning   (bounce > 5%,  OR complaint > 0.05%): multiplier = 0.5
 *   At-risk   (bounce > 8%,  OR complaint > 0.08%): multiplier = 0
 *
 * Bounce has 2% margin (we pause at 8%, Postmark at 10%); complaint has
 * 0.02% margin (we pause at 0.08%, Postmark at 0.1%) — chosen so a
 * project crossing our pause threshold has at least one cron cycle of
 * pause before Postmark's review queue activates.
 *
 * The at-risk branch flips `Settings.autoSendEnabled = false` and emits
 * an Insight row so the founder sees a red banner on next dashboard
 * load. Recovery (rates dropping back under thresholds on the next
 * tick) un-pauses by lifting autoSendEnabled only if the at-risk gate
 * armed it (we never overwrite a founder-disabled value).
 *
 * Sample-size floor: rates computed against fewer than 50 sends are
 * statistically meaningless (one bounce in 10 sends = 10%). Below the
 * floor we return multiplier=1.0 unconditionally — the warmup curve
 * is what protects reputation in this regime.
 */

import { PrismaService } from '../../../database/prisma.service.js';

export const SAMPLE_SIZE_FLOOR = 50;

export const BOUNCE_HALVE_THRESHOLD = 0.05; // 5%
export const BOUNCE_PAUSE_THRESHOLD = 0.08; // 8%
export const COMPLAINT_HALVE_THRESHOLD = 0.0005; // 0.05%
export const COMPLAINT_PAUSE_THRESHOLD = 0.0008; // 0.08% — 0.02% margin under Postmark's 0.1% cap

export type HealthMultiplier = 1 | 0.5 | 0;

export interface ProjectHealth {
  /** Trailing 24h send count for the project. */
  recentSends: number;
  /** 0..1 bounce rate across the 24h window. NaN-safe (0 when recentSends=0). */
  bounceRate: number;
  /** 0..1 complaint rate. */
  complaintRate: number;
  /** Multiplier the cron applies to the warmup-or-plan budget. */
  multiplier: HealthMultiplier;
  /** Human-readable trail of which thresholds tripped. Empty when healthy. */
  reasons: string[];
}

export async function fetchProjectHealth(
  prisma: PrismaService,
  projectId: string,
  now: Date = new Date(),
): Promise<ProjectHealth> {
  const windowStart = new Date(now.getTime() - 86_400_000); // 24h

  // Single grouped query — cheaper than three separate counts.
  // `email_send_logs` carries the LATEST per-message state in its
  // `status` column (Postmark webhooks advance it: sent → delivered
  // → opened → clicked, OR sent → bounced, OR delivered → complained).
  // Trailing-24h rates: count rows whose terminal state is bounced /
  // complained divided by total send count.
  const rows = await prisma.$queryRaw<
    Array<{ total: bigint; bounced: bigint; complained: bigint }>
  >`
    SELECT
      count(*)::bigint AS total,
      count(*) FILTER (WHERE status = 'bounced')::bigint AS bounced,
      count(*) FILTER (WHERE status = 'complained')::bigint AS complained
    FROM email_send_logs
    WHERE project_id = ${projectId}::uuid
      AND sent_at >= ${windowStart}
  `;

  const row = rows[0] ?? { total: 0n, bounced: 0n, complained: 0n };
  const total = Number(row.total);
  const bounced = Number(row.bounced);
  const complained = Number(row.complained);
  const bounceRate = total > 0 ? bounced / total : 0;
  const complaintRate = total > 0 ? complained / total : 0;

  const reasons: string[] = [];
  let multiplier: HealthMultiplier = 1;

  // Below the sample floor we trust the warmup curve instead of trying
  // to score 4 bounces in 20 sends as 20% — that's noise, not signal.
  if (total < SAMPLE_SIZE_FLOOR) {
    return { recentSends: total, bounceRate, complaintRate, multiplier: 1, reasons: [] };
  }

  // We record the reason for EVERY tripped threshold even if the
  // multiplier doesn't change (e.g. bounce already halving, complaint
  // also above its halve threshold). Diagnostic completeness — a
  // founder reading the log should see all the signals at play.
  if (bounceRate > BOUNCE_PAUSE_THRESHOLD) {
    multiplier = 0;
    reasons.push(`bounce_pause:${(bounceRate * 100).toFixed(2)}%`);
  } else if (bounceRate > BOUNCE_HALVE_THRESHOLD) {
    multiplier = 0.5;
    reasons.push(`bounce_halve:${(bounceRate * 100).toFixed(2)}%`);
  }

  if (complaintRate > COMPLAINT_PAUSE_THRESHOLD) {
    multiplier = 0;
    reasons.push(`complaint_pause:${(complaintRate * 100).toFixed(3)}%`);
  } else if (complaintRate > COMPLAINT_HALVE_THRESHOLD) {
    // Note: we always push the reason; multiplier only updates if it
    // was healthy. A bounce-halve + complaint-halve still produces
    // multiplier 0.5 (not 0.25) but the log shows both signals.
    if (multiplier === 1) multiplier = 0.5;
    reasons.push(`complaint_halve:${(complaintRate * 100).toFixed(3)}%`);
  }

  return { recentSends: total, bounceRate, complaintRate, multiplier, reasons };
}
