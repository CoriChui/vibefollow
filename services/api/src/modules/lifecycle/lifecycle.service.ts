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

    // Count ALL-TIME events per KeyAction.eventNames (since user.createdAt).
    // Single grouped query is more efficient than N findMany.
    const allEventCounts = await tx.event.groupBy({
      by: ['name'],
      where: {
        trackedUserId,
        occurredAt: { gte: user.createdAt },
      },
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

    // State machine — forward monotonic with at_risk → activated reverse edge.
    let nextStage: LifecycleStageType = user.lifecycleStage;
    if (nextStage === 'signed_up') nextStage = 'onboarding';
    if (nextStage === 'onboarding' && keyActionsDone.length >= activationThreshold)
      nextStage = 'activated';
    if (nextStage === 'activated' && hasConversion) nextStage = 'converted';
    if (nextStage === 'at_risk' && keyActionsDone.length >= activationThreshold)
      nextStage = 'activated';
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
    const weightedScore = keyActions.reduce((sum, ka) => {
      const matched = ka.eventNames.reduce((s, n) => s + (recentCountByName.get(n) ?? 0), 0);
      return sum + matched * ka.weight;
    }, 0);
    const engagementScore = Math.min(baseScore + weightedScore, ENGAGEMENT_SCORE_MAX);

    const changed = nextStage !== user.lifecycleStage || engagementScore !== user.engagementScore;
    if (changed) {
      await tx.trackedUser.update({
        where: { id: trackedUserId },
        data: { lifecycleStage: nextStage, engagementScore },
      });
      this.logger.log(
        { trackedUserId, projectId, nextStage, engagementScore },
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
    const allEventCounts = await this.prisma.event.groupBy({
      by: ['name'],
      where: { trackedUserId, occurredAt: { gte: user.createdAt } },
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
