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
}

/**
 * Pure async gate function.
 *
 * @param trackedUser - Snapshot of the TrackedUser row.
 * @param _settings   - Project Setting row (reserved for future use).
 * @param _prisma     - PrismaService (reserved for future rule expansion).
 */
export function doNotSendGate(
  trackedUser: TrackedUserSnapshot,
  _settings: SettingSnapshot,
  _prisma: PrismaService,
): Promise<DoNotSendResult> {
  try {
    const env = parseEnv(process.env);
    const minInactiveHours = env.AI_ENGINE_MIN_RECENT_INACTIVE_HOURS;

    // Rule 1: user must not be converted (lifecycle guard — converted = active paying customer
    // who doesn't need further onboarding nudges; they may still receive other rules, but
    // the current gate interprets "converted" as opted-out of the trigger-rule outreach for now).
    if (trackedUser.lifecycleStage === 'converted') {
      return Promise.resolve({ pass: false, reason: 'user_converted' });
    }

    // Rule 2: user must not be unsubscribed.
    if (trackedUser.lifecycleStage === 'unsubscribed') {
      return Promise.resolve({ pass: false, reason: 'user_unsubscribed' });
    }

    // Rule 3: no negative reply.
    //   Primary:  trackedUser.negativelyRepliedAt is set by ToneAnalyserService.
    //   Fallback: traits.last_reply_sentiment === 'negative' (legacy — kept for backward compat
    //             during migration from v0 sentiment-in-traits encoding).
    const hasNegativeReply =
      trackedUser.negativelyRepliedAt !== null ||
      trackedUser.traits.last_reply_sentiment === 'negative';
    if (hasNegativeReply) {
      return Promise.resolve({ pass: false, reason: 'negative_reply' });
    }

    // Rule 4: last_event_at must be older than AI_ENGINE_MIN_RECENT_INACTIVE_HOURS.
    // If lastEventAt is null, the user has never fired an event — we treat absence as
    // "inactive enough" (pass), since there's nothing recent to block on.
    if (trackedUser.lastEventAt !== null) {
      const lastEventAt = DateTime.fromJSDate(trackedUser.lastEventAt, { zone: 'UTC' });
      const hoursSinceLastEvent = DateTime.utc().diff(lastEventAt, 'hours').hours;
      if (hoursSinceLastEvent < minInactiveHours) {
        return Promise.resolve({ pass: false, reason: 'user_recently_active' });
      }
    }

    // Rule 5: user must not be manually disabled.
    if (trackedUser.manuallyDisabled) {
      return Promise.resolve({ pass: false, reason: 'manually_disabled' });
    }

    return Promise.resolve({ pass: true });
  } catch {
    return Promise.resolve({ pass: false, reason: 'gate_error' });
  }
}
