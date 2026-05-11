/**
 * Cohort signature — deterministic hash of a tracked user's structural state.
 *
 * Users sharing a signature receive substantively the same email for a given
 * trigger rule. Per-recipient differences (name, exact day count, etc.) are
 * handled via merge-tag substitution in `merge-tags.ts`, not the signature.
 *
 * v2 fields (see docs/cohort-based-draft-generation.md §3.2):
 *   - lifecycle_stage              (strongest single signal)
 *   - days_since_signup_bucket     (6 buckets, see DAYS_BUCKETS)
 *   - plan_tier                    (free|trial|paid|enterprise|unknown)
 *   - key_actions_count_bucket     ('0'|'1-2'|'3+')
 *   - most_recent_key_action       (single string — more discriminative than recency)
 *   - engagement_score_bucket      ('<10'|'10-30'|'30-60'|'60+')
 *   - team_size_bucket             ('solo'|'small_team'|'large_team'|'unknown')
 *   - locale                       ('en' today; future-proof for i18n)
 *
 * v1 had `key_actions_done_set` (powerset) which shattered cohorts at scale;
 * v2's bucketed (count, most_recent) caps cardinality.
 */

import { createHash } from 'crypto';

export interface CohortRelevantUser {
  /** ISO date-time when the tracked user was created (signup). */
  createdAt: Date;
  lifecycleStage: string;
  planName: string | null;
  /** Trait-derived plan (e.g. `traits.plan`). Resolved alongside `planName`. */
  traitPlan?: string | null | undefined;
  /** Ordered list of completed key-action names. Most recent FIRST. */
  keyActionsDone: readonly string[];
  engagementScore: number;
  /** Used to derive `team_size_bucket`; undefined when not captured. */
  teamSize?: number | null | undefined;
  /** Future i18n hook — defaults to 'en' when undefined. */
  locale?: string | null | undefined;
}

export type DaysBucket = '0-1' | '2-3' | '4-7' | '8-14' | '15-30' | '30+';
export type PlanTier = 'free' | 'trial' | 'paid' | 'enterprise' | 'unknown';
export type KeyActionsCount = '0' | '1-2' | '3+';
export type EngagementBucket = '<10' | '10-30' | '30-60' | '60+';
export type TeamSizeBucket = 'solo' | 'small_team' | 'large_team' | 'unknown';

const SCHEMA_VERSION = 'v2';

export function bucketDaysSinceSignup(createdAt: Date, now: Date = new Date()): DaysBucket {
  const days = Math.floor((now.getTime() - createdAt.getTime()) / (1000 * 60 * 60 * 24));
  if (days <= 1) return '0-1';
  if (days <= 3) return '2-3';
  if (days <= 7) return '4-7';
  if (days <= 14) return '8-14';
  if (days <= 30) return '15-30';
  return '30+';
}

export function normalizePlanTier(
  planName: string | null | undefined,
  traitPlan: string | null | undefined = null,
): PlanTier {
  // Treat empty string as nullish — a project that sets `planName: ''` should
  // fall through to traitPlan rather than being normalized to 'unknown'.
  const primary = planName && planName.trim() ? planName : null;
  const secondary = traitPlan && traitPlan.trim() ? traitPlan : null;
  const raw = (primary ?? secondary ?? '').toLowerCase().trim();
  if (!raw || raw === 'none' || raw === 'null') return 'unknown';
  if (raw === 'free' || raw === 'starter') return 'free';
  if (raw.includes('trial') || raw === 'demo') return 'trial';
  if (raw.includes('enterprise') || raw.includes('business')) return 'enterprise';
  // Anything that looks like a real plan name (pro, team, growth, etc.) → paid.
  return 'paid';
}

export function bucketKeyActionsCount(actions: readonly string[]): KeyActionsCount {
  if (actions.length === 0) return '0';
  if (actions.length <= 2) return '1-2';
  return '3+';
}

export function bucketEngagement(score: number): EngagementBucket {
  if (score < 10) return '<10';
  if (score < 30) return '10-30';
  if (score < 60) return '30-60';
  return '60+';
}

export function bucketTeamSize(size: number | null | undefined): TeamSizeBucket {
  if (size === null || size === undefined) return 'unknown';
  if (size <= 1) return 'solo';
  if (size <= 9) return 'small_team';
  return 'large_team';
}

/**
 * Compute the cohort signature for a user under a given trigger rule.
 *
 * `triggerRule` is part of the unique constraint on `cohort_drafts` so it does
 * not need to be in the hashed string — but including it makes the signature
 * self-describing and immune to misuse (e.g., looking up a `welcome` signature
 * under `payment_failed`).
 *
 * Returns the first 16 hex chars of a SHA-256 over the canonical v2 record.
 * 16 hex chars = 64 bits of entropy = effectively zero collision risk per
 * project.
 */
export function computeCohortSignature(
  user: CohortRelevantUser,
  triggerRule: string,
  now: Date = new Date(),
): string {
  const mostRecent = user.keyActionsDone[0] ?? 'none';
  const locale = (user.locale ?? 'en').toLowerCase();

  const canonical = [
    SCHEMA_VERSION,
    triggerRule,
    user.lifecycleStage,
    bucketDaysSinceSignup(user.createdAt, now),
    normalizePlanTier(user.planName, user.traitPlan ?? null),
    bucketKeyActionsCount(user.keyActionsDone),
    mostRecent,
    bucketEngagement(user.engagementScore),
    bucketTeamSize(user.teamSize ?? null),
    locale,
  ].join(':');

  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Decode a signature back into its inputs — for debugging + audit only.
 * NOT a reverse hash (the SHA-256 is one-way); we just return the canonical
 * string components a caller would have used to produce the signature.
 *
 * Useful for logging "this cohort represents users matching profile X" so an
 * operator can answer "why did this user get this draft?"
 */
export function describeCohortInputs(
  user: CohortRelevantUser,
  triggerRule: string,
  now: Date = new Date(),
): Record<string, string> {
  return {
    schema: SCHEMA_VERSION,
    triggerRule,
    lifecycleStage: user.lifecycleStage,
    daysSinceSignup: bucketDaysSinceSignup(user.createdAt, now),
    planTier: normalizePlanTier(user.planName, user.traitPlan ?? null),
    keyActionsCount: bucketKeyActionsCount(user.keyActionsDone),
    mostRecentKeyAction: user.keyActionsDone[0] ?? 'none',
    engagementBucket: bucketEngagement(user.engagementScore),
    teamSizeBucket: bucketTeamSize(user.teamSize ?? null),
    locale: (user.locale ?? 'en').toLowerCase(),
  };
}
