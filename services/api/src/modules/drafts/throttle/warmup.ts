/**
 * Per-domain warmup curve.
 *
 * Postmark's published guidance for warming a new sender domain
 * (https://postmarkapp.com/guides/how-to-warm-up-a-domain) caps daily
 * volume on a ramp that grows for ~3 weeks before reaching mature
 * send rate. ISPs (Gmail, Outlook, Yahoo, Apple) score new senders
 * based on the first ~30 days of behavior — bursting on day 1 hurts
 * inbox placement for months.
 *
 * We model this per-project: the warmup clock starts when
 * `Domain.dkim_verified_at` is set (the moment we can sign mail with
 * the customer's domain and ISPs can begin attributing reputation).
 *
 * The cron evaluates `warmupHourlyBudget(domain.dkim_verified_at, now)`
 * on each tick. A `null` return means "domain is past warmup; use the
 * plan ceiling instead." A numeric return means "this is the cap for
 * the next hour, regardless of plan tier."
 *
 * The curve below is Postmark's table converted to hourly (~12 active
 * hours/day after quiet-hours suppression), rounded UP to preserve
 * each tier's daily target. e.g. 200/day ÷ 12 = 16.67/h → 17/h
 * (16/h × 12 = 192/day, undershoots the target). One curve per
 * project — Postmark's per-mailbox-provider curve is more aggressive
 * (multiplies by the number of major providers in the recipient mix),
 * but we apply the conservative per-project cap because we don't know
 * recipient provider distribution at deadline-cron time.
 *
 * Day mapping:
 *   0-1   →   4/h   (50/day)
 *   2-3   →  17/h   (200/day)
 *   4-6   →  33/h   (400/day)
 *   7-9   →  50/h   (600/day)
 *  10-13  → 125/h   (1500/day)
 *  14-16  → 250/h   (3000/day)
 *  17-20  → 416/h   (5000/day)
 *  21+    → null    (warmup complete; plan ceiling governs)
 */

const MS_PER_DAY = 86_400_000;

export function warmupHourlyBudget(
  dkimVerifiedAt: Date | null,
  now: Date = new Date(),
): number | null {
  if (dkimVerifiedAt === null) {
    // No verified domain → upstream gate already prevents sending.
    // We return 0 defensively so a misconfigured caller never burns
    // sender reputation.
    return 0;
  }

  const elapsedMs = now.getTime() - dkimVerifiedAt.getTime();
  if (elapsedMs < 0) {
    // Clock skew or test fixture in the future — treat as "verified now."
    return 4;
  }

  const days = Math.floor(elapsedMs / MS_PER_DAY);

  if (days <= 1) return 4;
  if (days <= 3) return 17;
  if (days <= 6) return 33;
  if (days <= 9) return 50;
  if (days <= 13) return 125;
  if (days <= 16) return 250;
  if (days <= 20) return 416;
  return null;
}
