/**
 * Do-not-send gate.
 *
 * ALL 5 conditions must pass (fail-closed). If any condition fails, the gate
 * returns { pass: false, reason }. If the prisma call throws, the gate returns
 * { pass: false, reason: 'gate_error' } (defensive fail-closed).
 *
 * Rule 3 (no negative reply) migration notes:
 *   - Primary signal: TrackedUser.negativelyRepliedAt — set by ToneAnalyserService
 *     when a reply is classified as negative.
 *   - Backward-compat: traits.last_reply_sentiment === 'negative' is still checked
 *     via OR to support users whose sentiment was recorded before negativelyRepliedAt
 *     was introduced.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../database/prisma.service.js';
import { parseEnv } from '@ai-revenue-manager/shared';

export interface TrackedUserSnapshot {
  id: string;
  /**
   * Project ID — required for the suppression-table lookup. Each project
   * maintains its own suppression list, so the same email can be suppressed
   * for one project but not another.
   */
  projectId: string;
  /**
   * Email address — required for the suppression-table lookup. May be null
   * for users that haven't been identified yet (track-only event flow);
   * such users skip the suppression check (nothing to match against).
   */
  email: string | null;
  lifecycleStage: string;
  traits: Record<string, unknown>;
  lastEventAt: Date | null;
  manuallyDisabled: boolean;
  /** Set by ToneAnalyserService when a reply with tone='negative' is persisted. */
  negativelyRepliedAt: Date | null;
}

export interface SettingSnapshot {
  /** unused in gate but kept for interface completeness */
  frequencyPreset: string;
}

export interface DoNotSendResult {
  pass: boolean;
  reason?: string;
  /** Populated only when `reason === 'gate_error'` — the underlying error message for diagnosis. */
  error?: string;
}

export interface DoNotSendGateOptions {
  /**
   * The rule kind being evaluated for this user. Used to bypass Rule 4
   * (recent-activity inactivity gate) for event-reaction rules where the
   * trigger event IS the recent activity. Without this, rules like
   * `welcome` / `payment_failed` / `trial_expiring` / `plan_limit_upsell`
   * silently wait `AI_ENGINE_MIN_RECENT_INACTIVE_HOURS` after the event
   * before firing — making the rule late by design rather than fresh.
   */
  triggerRuleKind?: string;
}

/**
 * Rule kinds that react to a specific lifecycle event and intentionally
 * fire RIGHT AFTER the user's most recent activity. For these, Rule 4
 * (recent-activity gate) is bypassed — the gate's "don't pester an
 * actively-engaged user" intent doesn't apply when the activity IS the
 * trigger event. Engagement-axis nudges (`activation_nudge`,
 * `conversion_push`, `at_risk_winback`, etc.) remain gated normally.
 */
const RECENT_ACTIVITY_BYPASS_RULES = new Set<string>([
  'welcome',
  'payment_failed',
  'plan_limit_upsell',
  'trial_expiring',
]);

/**
 * Pure async gate function.
 *
 * @param trackedUser - Snapshot of the TrackedUser row.
 * @param _settings   - Project Setting row (reserved for future use).
 * @param prisma      - PrismaService — used for the suppression-table lookup
 *                       (Rule 6). Reserved for future rule expansion as well.
 * @param options     - Optional. Pass `triggerRuleKind` so event-reaction
 *                       rules bypass the recent-activity gate.
 */
export async function doNotSendGate(
  trackedUser: TrackedUserSnapshot,
  _settings: SettingSnapshot,
  prisma: PrismaService,
  options?: DoNotSendGateOptions,
): Promise<DoNotSendResult> {
  try {
    const env = parseEnv(process.env);
    const minInactiveHours = env.AI_ENGINE_MIN_RECENT_INACTIVE_HOURS;

    // Rule 1: user must not be unsubscribed (terminal stage — never engage again).
    if (trackedUser.lifecycleStage === 'unsubscribed') {
      return { pass: false, reason: 'user_unsubscribed' };
    }

    // The previous version of this gate also blocked `lifecycleStage === 'converted'`
    // wholesale. That blanket-blocked every paying customer from every rule — a
    // direct contradiction of the Revenue Manager positioning, since expansion-
    // axis rules (plan-limit upsell, renewal reminders, seat invites, etc.)
    // explicitly target converted users. The check has been moved to each rule's
    // per-stage `lifecycleStage` filter, where it belongs: rules that should NOT
    // engage paying customers list only pre-conversion stages; rules that SHOULD
    // include them in the filter.

    // Rule 3: no negative reply.
    //   Primary:  trackedUser.negativelyRepliedAt is set by ToneAnalyserService.
    //   Fallback: traits.last_reply_sentiment === 'negative' (legacy — kept for backward compat
    //             during migration from v0 sentiment-in-traits encoding).
    const hasNegativeReply =
      trackedUser.negativelyRepliedAt !== null ||
      trackedUser.traits.last_reply_sentiment === 'negative';
    if (hasNegativeReply) {
      return { pass: false, reason: 'negative_reply' };
    }

    // Rule 4: last_event_at must be older than AI_ENGINE_MIN_RECENT_INACTIVE_HOURS.
    // If lastEventAt is null, the user has never fired an event — we treat absence as
    // "inactive enough" (pass), since there's nothing recent to block on.
    //
    // Bypassed for RECENT_ACTIVITY_BYPASS_RULES — for those rule kinds the
    // recent event IS the trigger, so blocking on it would defeat the rule.
    const bypassRecentActivity =
      options?.triggerRuleKind !== undefined &&
      RECENT_ACTIVITY_BYPASS_RULES.has(options.triggerRuleKind);
    if (!bypassRecentActivity && trackedUser.lastEventAt !== null) {
      const lastEventAt = DateTime.fromJSDate(trackedUser.lastEventAt, { zone: 'UTC' });
      const hoursSinceLastEvent = DateTime.utc().diff(lastEventAt, 'hours').hours;
      if (hoursSinceLastEvent < minInactiveHours) {
        return { pass: false, reason: 'user_recently_active' };
      }
    }

    // Rule 5: user must not be manually disabled.
    if (trackedUser.manuallyDisabled) {
      return { pass: false, reason: 'manually_disabled' };
    }

    // Rule 6: user must not be on the project's suppression list. The suppression
    // list is the authoritative CAN-SPAM record — populated by inbound unsubscribe
    // clicks, hard bounces, and spam complaints. Without this check the gate would
    // let suppressed users reach draft generation (which costs Anthropic tokens),
    // only to be rejected at send-orchestrator time. Catching it here keeps every
    // suppressed user out of the Claude pipeline entirely.
    if (trackedUser.email !== null && trackedUser.email.length > 0) {
      const suppressed = await prisma.suppression.findUnique({
        where: {
          projectId_emailLower: {
            projectId: trackedUser.projectId,
            emailLower: trackedUser.email.toLowerCase(),
          },
        },
        select: { id: true, status: true },
      });
      if (suppressed !== null) {
        return { pass: false, reason: `suppressed_${suppressed.status}` };
      }
    }

    return { pass: true };
  } catch (err) {
    return {
      pass: false,
      reason: 'gate_error',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
