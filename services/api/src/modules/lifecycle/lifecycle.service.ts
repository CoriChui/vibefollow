import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DateTime } from 'luxon';
import type { Prisma } from '@prisma/client';
import { parseEnv } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import {
  TERMINAL_STAGES,
  ENGAGEMENT_SCORE_BASE_CAP,
  ENGAGEMENT_SCORE_MAX,
  ENGAGEMENT_WINDOW_DAYS,
} from './lifecycle.constants.js';
import type {
  KeyActionProgress,
  LifecycleStageType,
  RecomputeResult,
  TrackedUserProfile,
} from './lifecycle.types.js';

@Injectable()
export class LifecycleService {
  private readonly logger = new Logger(LifecycleService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Recompute lifecycle stage + engagement score for a user.
   * MUST be called from inside an open prisma.$transaction so the recompute is atomic with the
   * triggering write (event insert in IngestProcessor).
   *
   * - TERMINAL stages (unsubscribed, churned) are NEVER mutated.
   * - Activation counting is ALL-TIME (since user.createdAt).
   * - engagement_score uses rolling ENGAGEMENT_WINDOW_DAYS (30).
   * - Forward-monotonic transitions, with one reverse edge: at_risk → activated on next event.
   * - Updates DB ONLY when stage OR score changed.
   */
  async recomputeForUser(
    tx: Prisma.TransactionClient,
    projectId: string,
    trackedUserId: string,
    opts?: { now?: DateTime },
  ): Promise<RecomputeResult> {
    const now = opts?.now ?? DateTime.utc();

    // ── Per-user advisory lock ──────────────────────────────────────────────
    // The IngestProcessor runs at concurrency: 10. Without a per-user lock,
    // two events for the same trackedUser racing through recomputeForUser can
    // both read the same lifecycleStage snapshot, both compute the next stage,
    // and the second update silently overwrites the first — losing the effect
    // of the earlier event. Postgres advisory locks scoped to the transaction
    // serialize concurrent recomputes for the same user without blocking
    // unrelated rows. Auto-released on commit/rollback.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${trackedUserId}, 0))`;

    const user = await tx.trackedUser.findUnique({ where: { id: trackedUserId } });
    if (!user || user.projectId !== projectId) {
      throw new Error(`TrackedUser ${trackedUserId} not found for project ${projectId}`);
    }

    // Short-circuit: terminal states are immutable.
    const terminalStages: readonly string[] = TERMINAL_STAGES;
    if (terminalStages.includes(user.lifecycleStage)) {
      return {
        stage: user.lifecycleStage,
        engagementScore: user.engagementScore,
        keyActionsDone: [],
        keyActionsMissing: [],
        changed: false,
      };
    }

    const keyActions = await tx.keyAction.findMany({
      where: { projectId },
      orderBy: { position: 'asc' },
    });

    // Count ALL-TIME events per KeyAction.eventNames.
    // Single grouped query is more efficient than N findMany.
    //
    // No `occurredAt: { gte: user.createdAt }` bound: TrackedUser.createdAt is
    // the row-insert timestamp, which lags the real signup time for backfilled
    // or migrated users. Filtering on it silently dropped historical events
    // and caused those users to deadlock at `onboarding` regardless of how
    // much activity they had accumulated. Event.trackedUserId is the only
    // necessary scope — events are FK-bound to a single user for life.
    const allEventCounts = await tx.event.groupBy({
      by: ['name'],
      where: { trackedUserId },
      _count: { _all: true },
    });
    const allTimeCountByName = new Map<string, number>(
      allEventCounts.map((row) => [row.name, row._count._all]),
    );

    const progress: KeyActionProgress[] = keyActions.map((ka) => {
      const count = ka.eventNames.reduce(
        (sum, evName) => sum + (allTimeCountByName.get(evName) ?? 0),
        0,
      );
      return {
        name: ka.name,
        count,
        requiredCount: ka.requiredCount,
        satisfied: count >= ka.requiredCount,
      };
    });
    const keyActionsDone = progress.filter((p) => p.satisfied);
    const keyActionsMissing = progress.filter((p) => !p.satisfied);

    // Conversion check: any satisfied KeyAction with isConversion=true (robust: sum all eventNames).
    const hasConversion = keyActions.some(
      (ka) =>
        ka.isConversion &&
        ka.eventNames.reduce((s, n) => s + (allTimeCountByName.get(n) ?? 0), 0) >= ka.requiredCount,
    );

    const env = parseEnv(process.env);
    const activationThreshold = env.LIFECYCLE_ACTIVATION_THRESHOLD;

    // Fallback heuristic — when a project hasn't defined any KeyActions yet,
    // approximate "did meaningful work" by counting distinct non-signup event
    // names. Without this fallback, every project starts in a deadlock where
    // `keyActionsDone.length` is permanently 0, which means `onboarding →
    // activated` never fires and the entire downstream funnel (activation,
    // conversion, at_risk, churn) is unreachable. Once the founder defines a
    // single KeyAction, the explicit definition takes precedence.
    const distinctNonSignupEventCount = Array.from(allTimeCountByName.keys()).filter(
      (name) => name !== 'user_signed_up',
    ).length;
    const activationSatisfied =
      keyActions.length === 0
        ? distinctNonSignupEventCount >= activationThreshold
        : keyActionsDone.length >= activationThreshold;

    // State machine — forward monotonic with at_risk → activated reverse edge.
    // The subscription/billing transitions (trial, past_due, cancelled) are
    // layered on AFTER the engagement-score computation below — that ordering
    // keeps the existing test mocks (all-time → 30d-rolling) unchanged and
    // groups the new third event query with its consumers.
    let nextStage: LifecycleStageType = user.lifecycleStage;
    if (nextStage === 'signed_up') nextStage = 'onboarding';
    if (nextStage === 'onboarding' && activationSatisfied) nextStage = 'activated';
    if (nextStage === 'activated' && hasConversion) nextStage = 'converted';
    if (nextStage === 'at_risk' && activationSatisfied) nextStage = 'activated';
    // Note: do NOT downgrade activated/converted to onboarding; transitions are otherwise monotonic.

    // engagement_score: rolling ENGAGEMENT_WINDOW_DAYS days.
    const windowStart = now.minus({ days: ENGAGEMENT_WINDOW_DAYS }).toJSDate();
    const recentEventCounts = await tx.event.groupBy({
      by: ['name'],
      where: { trackedUserId, occurredAt: { gte: windowStart } },
      _count: { _all: true },
    });
    const recentCountByName = new Map<string, number>(
      recentEventCounts.map((row) => [row.name, row._count._all]),
    );
    const totalRecentEvents = [...recentCountByName.values()].reduce((a, b) => a + b, 0);
    const baseScore = Math.min(totalRecentEvents, ENGAGEMENT_SCORE_BASE_CAP);
    // Weighted score: for each EVENT NAME, take the highest weight
    // assigned by any KeyAction that lists it. Pre-2026-05-27 the loop
    // summed `count * ka.weight` independently per KeyAction, so an
    // event name listed in two KeyActions (e.g. weight 5 and weight 8)
    // counted twice — total weight 13 instead of 8. We now build a
    // name → highest-weight map first, then apply each event's count
    // exactly once at its dominant weight.
    const highestWeightByEventName = new Map<string, number>();
    for (const ka of keyActions) {
      for (const name of ka.eventNames) {
        const prior = highestWeightByEventName.get(name) ?? 0;
        if (ka.weight > prior) highestWeightByEventName.set(name, ka.weight);
      }
    }
    let weightedScore = 0;
    for (const [name, count] of recentCountByName) {
      const weight = highestWeightByEventName.get(name);
      if (weight !== undefined) weightedScore += count * weight;
    }
    const engagementScore = Math.min(baseScore + weightedScore, ENGAGEMENT_SCORE_MAX);

    // ── Subscription/billing transitions (third query) ─────────────────────
    // Layered on top of the event-count-driven state machine above. We need
    // most-recent timestamps for trial_started, subscription_changed,
    // subscription_cancelled, and payment_failed so cause/effect ordering
    // holds (e.g. past_due → activated when a successful subscription_changed
    // lands AFTER a payment_failed).
    const subscriptionEventTimestamps = await tx.event.groupBy({
      by: ['name'],
      where: {
        trackedUserId,
        name: {
          in: ['trial_started', 'subscription_changed', 'subscription_cancelled', 'payment_failed'],
        },
      },
      _max: { occurredAt: true },
    });
    const lastEventAtByName = new Map<string, Date>(
      subscriptionEventTimestamps
        .filter((row) => row._max.occurredAt !== null)
        .map((row) => [row.name, row._max.occurredAt as Date]),
    );
    const trialStartedAt = lastEventAtByName.get('trial_started') ?? null;
    const lastSubChange = lastEventAtByName.get('subscription_changed') ?? null;
    const cancelledAt = lastEventAtByName.get('subscription_cancelled') ?? null;
    const lastPaymentFailed = lastEventAtByName.get('payment_failed') ?? null;

    // Trial — promote onboarding to trial when trial_started lands and the user
    // hasn't already moved into a paid plan. (signed_up is unreachable here:
    // the cascade above already advances it to onboarding.)
    if (
      nextStage === 'onboarding' &&
      trialStartedAt !== null &&
      (lastSubChange === null || lastSubChange < trialStartedAt)
    ) {
      nextStage = 'trial';
    }

    // Trial → activated when a subscription_changed event lands after trial_started.
    if (
      nextStage === 'trial' &&
      lastSubChange !== null &&
      (trialStartedAt === null || lastSubChange > trialStartedAt)
    ) {
      nextStage = 'activated';
    }

    // Tier 1 conversion — a `subscription_changed` event promotes to
    // `converted` ONLY when the resulting plan has revenue
    // (`user.planMrr > 0`). Downgrades to free-tier (planMrr=0 or
    // null after the event) preserve the current stage rather than
    // mark the user as converted on the way out. The ingest pipeline
    // writes the plan denorm fields (planMrr/planName/planInterval)
    // BEFORE recomputeForUser runs, so `user.planMrr` at this point
    // reflects the just-applied change.
    //
    // Critical for no-trial paid products (e.g. StartClaw): users skip
    // the `trial` stage entirely and the engine would deadlock at
    // `onboarding` without this promotion. KeyActions cover the
    // product-specific activation (Tier 2 forward funnel); this rule
    // covers the billing axis only. The past_due / cancelled rules
    // below still override when their conditions hold.
    const onActiveRevenue = typeof user.planMrr === 'number' && user.planMrr > 0;
    if (
      lastSubChange !== null &&
      onActiveRevenue &&
      ['onboarding', 'trial', 'activated'].includes(nextStage)
    ) {
      nextStage = 'converted';
    }

    // Past due — payment_failed more recent than the last successful subscription_changed.
    // Applies to active-revenue states (trial/activated/converted/at_risk) and idempotently
    // re-confirms past_due if it's the current state.
    if (
      lastPaymentFailed !== null &&
      (lastSubChange === null || lastPaymentFailed > lastSubChange) &&
      ['trial', 'activated', 'converted', 'at_risk', 'past_due'].includes(nextStage)
    ) {
      nextStage = 'past_due';
    }

    // Recover from past_due — successful subscription_changed lands after the failure.
    // Restore the prior conversion designation if the user had ever satisfied
    // conversion criteria; otherwise land in activated. Without this, a paying
    // customer with a card decline gets silently demoted from converted →
    // past_due → activated, losing analytics + trigger-rule eligibility tied to
    // conversion status.
    if (
      nextStage === 'past_due' &&
      lastSubChange !== null &&
      lastPaymentFailed !== null &&
      lastSubChange > lastPaymentFailed
    ) {
      nextStage = hasConversion ? 'converted' : 'activated';
    }

    // Cancelled — any subscription_cancelled event short-circuits everything
    // except terminal states (already excluded above by the TERMINAL_STAGES guard).
    if (cancelledAt !== null && (lastSubChange === null || lastSubChange < cancelledAt)) {
      nextStage = 'cancelled';
    }

    // Cancelled → recovery — when the founder re-subscribes after cancelling
    // (subscription_changed AFTER the cancellation timestamp), pull them out
    // of cancelled. Same conversion-preservation rule as past_due recovery:
    // re-subscribed users who previously converted go back to `converted`,
    // not `activated`.
    if (
      nextStage === 'cancelled' &&
      cancelledAt !== null &&
      lastSubChange !== null &&
      lastSubChange > cancelledAt
    ) {
      nextStage = hasConversion ? 'converted' : 'activated';
    }

    const stageChanged = nextStage !== user.lifecycleStage;
    const changed = stageChanged || engagementScore !== user.engagementScore;
    if (changed) {
      // `stageEnteredAt` is set ONLY when the stage itself transitions —
      // pure score recomputes leave it untouched. The re-engagement and
      // win-back rules read it as a real "time-in-stage" anchor instead
      // of the unreliable `updatedAt` proxy they used before 2026-05-27.
      await tx.trackedUser.update({
        where: { id: trackedUserId },
        data: stageChanged
          ? { lifecycleStage: nextStage, engagementScore, stageEnteredAt: new Date() }
          : { lifecycleStage: nextStage, engagementScore },
      });
      this.logger.log(
        { trackedUserId, projectId, nextStage, engagementScore, stageChanged },
        'Lifecycle recomputed',
      );
    }

    return { stage: nextStage, engagementScore, keyActionsDone, keyActionsMissing, changed };
  }

  /**
   * Build the read-only profile shape for the GET /profile endpoint.
   * Uses prisma directly (not in a transaction) — this is a pure read.
   */
  async buildProfile(
    projectId: string,
    trackedUserId: string,
    opts?: { now?: DateTime },
  ): Promise<TrackedUserProfile> {
    const now = opts?.now ?? DateTime.utc();
    const user = await this.prisma.trackedUser.findFirst({
      where: { id: trackedUserId, projectId },
    });
    if (!user) {
      throw new NotFoundException({
        errors: [{ code: 'tracked_user_not_found', message: 'Tracked user not found.' }],
      });
    }
    const keyActions = await this.prisma.keyAction.findMany({
      where: { projectId },
      orderBy: { position: 'asc' },
    });
    // No `occurredAt: { gte: user.createdAt }` bound — `recomputeForUser`
    // dropped this filter for backfilled users (their TrackedUser row
    // was inserted today but their real-world events occurred months
    // ago). The two paths must agree: founder views the GET /profile
    // endpoint and expects the SAME `keyActionsDone` count the engine
    // is using for stage decisions.
    const allEventCounts = await this.prisma.event.groupBy({
      by: ['name'],
      where: { trackedUserId },
      _count: { _all: true },
    });
    const countByName = new Map<string, number>(
      allEventCounts.map((row) => [row.name, row._count._all]),
    );
    const progress: KeyActionProgress[] = keyActions.map((ka) => {
      const count = ka.eventNames.reduce((sum, n) => sum + (countByName.get(n) ?? 0), 0);
      return {
        name: ka.name,
        count,
        requiredCount: ka.requiredCount,
        satisfied: count >= ka.requiredCount,
      };
    });
    const daysSinceLastEvent = user.lastEventAt
      ? Math.floor(now.diff(DateTime.fromJSDate(user.lastEventAt), 'days').days)
      : null;
    return {
      id: user.id,
      externalUserId: user.externalUserId,
      email: user.email,
      timezone: user.timezone,
      lifecycleStage: user.lifecycleStage,
      engagementScore: user.engagementScore,
      lastEventAt: user.lastEventAt ? user.lastEventAt.toISOString() : null,
      daysSinceLastEvent,
      keyActionsDone: progress.filter((p) => p.satisfied),
      keyActionsMissing: progress.filter((p) => !p.satisfied),
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }
}
