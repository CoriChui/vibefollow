/**
 * BenchmarksService — computes deliverability + engagement + conversion
 * metrics for a project across a configurable time range.
 *
 * All metrics are computed from existing tables — no new state required:
 *  - `email_send_logs` for sent / delivered / opened / clicked / bounced / complained
 *  - `replies` for inbound reply count
 *  - `events` joined to `key_actions.is_conversion = true` for conversions
 *
 * Conversion rate is **per-user with a 7-day attribution window**: of the
 * unique recipients who got a delivered email in the range, what fraction
 * fired a conversion-flagged key-action within 7 days of the delivery.
 * This matches typical lifecycle-conversion framing and avoids double-
 * counting users who get multiple emails in the same window.
 */

import { Injectable, Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';

export type BenchmarkRange = 'mtd' | '7d' | '30d' | '90d';

export interface CostSummary {
  range: BenchmarkRange;
  /** ISO range bounds, inclusive of `from`, exclusive of `to`. */
  from: string;
  to: string;
  draftsCount: number;
  /** USD × 1,000,000, integer. Render as `$X.XX` by dividing by 1e6. */
  totalCostMicroUsd: number;
  /** µUSD; null when draftsCount=0. */
  medianCostMicroUsd: number | null;
  /** 0–1 float; null when no input tokens recorded. */
  cacheHitRatio: number | null;
  totalInputTokens: number;
  totalCachedInputTokens: number;
  totalOutputTokens: number;
  modelsUsed: string[];
}

/** Phase-3 A/B support: 4-strategy split of BenchmarksResult. */
export type DraftGenerationStrategy =
  | 'per_user_sonnet'
  | 'per_user_haiku'
  | 'cohort_only'
  | 'cohort_with_opener';

export const DRAFT_GENERATION_STRATEGIES: readonly DraftGenerationStrategy[] = [
  'per_user_sonnet',
  'per_user_haiku',
  'cohort_only',
  'cohort_with_opener',
];

export interface SubjectAbArm {
  /** Email statuses excluding opened/clicked/bounced/complained — the "stayed sent" bucket. */
  sent: number;
  /** Sum of opened + clicked statuses. */
  opened: number;
  /** Bounced + complained — excluded from open-rate denominator. */
  bounced: number;
  /** Total rows in this arm across all statuses (sent + opened + bounced). */
  total: number;
  /** opened / (total - bounced) × 100, rounded to 0.1. null when sample size < 10. */
  openRate: number | null;
}

export interface SubjectAbSummary {
  range: BenchmarkRange;
  from: string;
  to: string;
  variantA: SubjectAbArm;
  variantB: SubjectAbArm;
  /** 'A' | 'B' = winner with >2pp gap; 'tie' = ≤2pp; null = insufficient sample. */
  winner: 'A' | 'B' | 'tie' | null;
}

export interface BenchmarksByStrategyResult {
  range: BenchmarkRange;
  from: string;
  to: string;
  /** Per-strategy slice. Strategies with zero sends in range still appear (zeroed). */
  byStrategy: Record<DraftGenerationStrategy, BenchmarksResult>;
}

export interface BenchmarksResult {
  range: BenchmarkRange;
  /** ISO range bounds, inclusive of `from`, exclusive of `to`. */
  from: string;
  to: string;
  /** Raw counts. */
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  replied: number;
  uniqueRecipients: number;
  conversions: number;
  /** Rates as 0–1 floats; null when the denominator is too small to be meaningful. */
  deliverabilityRate: number | null;
  bounceRate: number | null;
  complaintRate: number | null;
  openRate: number | null;
  clickRate: number | null;
  replyRate: number | null;
  conversionRate: number | null;
}

/** Below this volume, individual events swing rates wildly. Hide rates. */
const MIN_SAMPLES_FOR_RATES = 20;
/** Conversion attribution window: a key-action within N days of delivery counts. */
const CONVERSION_ATTRIBUTION_DAYS = 7;

@Injectable()
export class BenchmarksService {
  private readonly logger = new Logger(BenchmarksService.name);

  constructor(private readonly prisma: PrismaService) {}

  async forProject(
    projectId: string,
    range: BenchmarkRange,
    /**
     * Phase-3 A/B support: when set, restrict aggregation to email_send_logs
     * whose originating Draft has the given generation_strategy. Used by
     * `forProjectByStrategy` below; defaults to "all drafts".
     */
    generationStrategy?: string,
  ): Promise<BenchmarksResult> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timezone: true },
    });

    const { from, to } = this.resolveRange(range, project.timezone);

    // Strategy filter (Phase 3): translates to `EmailSendLog WHERE draft.generation_strategy = ?`.
    // For Phase 4 audit-durability, we also accept rows whose `cohort_draft_id`
    // is set even after their Draft has been cleaned up — but until 4a ships,
    // we filter through the draft relation directly.
    const strategyFilter =
      generationStrategy != null ? { draft: { is: { generationStrategy } } } : {};

    // Single-pass aggregation by status. `groupBy` with a `_count` is the
    // most concise Prisma query for this; an alternative is six parallel
    // counts but that's six round-trips for one logical question.
    const statusGroups = await this.prisma.emailSendLog.groupBy({
      by: ['status'],
      where: { projectId, sentAt: { gte: from, lt: to }, ...strategyFilter },
      _count: true,
    });

    const counts = {
      sent: 0,
      delivered: 0,
      opened: 0,
      clicked: 0,
      bounced: 0,
      complained: 0,
    };
    for (const g of statusGroups) {
      counts[g.status] = g._count ?? 0;
    }
    // `sent` in our enum is "left the door" — not a terminal status. The
    // total volume that matters for ratios is the SUM of all statuses.
    const totalLogs =
      counts.sent +
      counts.delivered +
      counts.opened +
      counts.clicked +
      counts.bounced +
      counts.complained;

    const [replied, uniqueRecipientsResult] = await Promise.all([
      this.prisma.reply.count({
        // Replies don't carry a generation_strategy directly; reach through
        // the originating draft when filtering by strategy so per-arm
        // reply-rate calculations stay meaningful in A/B mode.
        where: {
          projectId,
          receivedAt: { gte: from, lt: to },
          ...(generationStrategy != null ? { draft: { is: { generationStrategy } } } : {}),
        },
      }),
      // Distinct recipient count for conversion-rate denominator. We use the
      // tracked-user id rather than the to-email so re-emailed addresses
      // (after a typo fix etc.) collapse to one user.
      this.prisma.emailSendLog.findMany({
        where: { projectId, sentAt: { gte: from, lt: to }, ...strategyFilter },
        select: { trackedUserId: true, sentAt: true },
        distinct: ['trackedUserId'],
      }),
    ]);

    // Drop logs whose TrackedUser was deleted (REQ-101 retention: audit rows
    // outlive their tracked user via ON DELETE SET NULL). For conversion
    // attribution, anonymous-row sends simply don't count toward the funnel.
    const withTrackedUser = uniqueRecipientsResult.filter(
      (r): r is { trackedUserId: string; sentAt: Date } => r.trackedUserId !== null,
    );
    const uniqueRecipients = withTrackedUser.length;

    const conversions = await this.computeConversions(
      projectId,
      withTrackedUser.map((r) => ({ trackedUserId: r.trackedUserId, sentAt: r.sentAt })),
    );

    return {
      range,
      from: from.toISOString(),
      to: to.toISOString(),
      sent: counts.sent,
      delivered: counts.delivered,
      opened: counts.opened,
      clicked: counts.clicked,
      bounced: counts.bounced,
      complained: counts.complained,
      replied,
      uniqueRecipients,
      conversions,
      deliverabilityRate: rateOrNull(counts.delivered + counts.opened + counts.clicked, totalLogs),
      bounceRate: rateOrNull(counts.bounced, totalLogs),
      complaintRate: rateOrNull(counts.complained, totalLogs),
      // Open + click denominators use deliverable volume — emails that
      // bounced never had a chance to be opened.
      openRate: rateOrNull(
        counts.opened + counts.clicked,
        counts.delivered + counts.opened + counts.clicked,
      ),
      clickRate: rateOrNull(counts.clicked, counts.delivered + counts.opened + counts.clicked),
      replyRate: rateOrNull(replied, uniqueRecipients),
      conversionRate: rateOrNull(conversions, uniqueRecipients),
    };
  }

  /**
   * Counts unique tracked users who fired a conversion-flagged key-action
   * within the attribution window after their first delivery in the range.
   */
  private async computeConversions(
    projectId: string,
    recipients: Array<{ trackedUserId: string; sentAt: Date }>,
  ): Promise<number> {
    if (recipients.length === 0) return 0;

    const conversionKeyActions = await this.prisma.keyAction.findMany({
      where: { projectId, isConversion: true },
      select: { name: true },
    });
    if (conversionKeyActions.length === 0) return 0;
    const conversionNames = conversionKeyActions.map((k) => k.name);

    // Per-user attribution: for each unique recipient, did ANY conversion
    // event for them occur within `CONVERSION_ATTRIBUTION_DAYS` of their
    // earliest delivery in the range? We compute the earliest sentAt per
    // user, then run a single grouped event query, then intersect.
    const earliestByUser = new Map<string, Date>();
    for (const r of recipients) {
      const prev = earliestByUser.get(r.trackedUserId);
      if (!prev || r.sentAt < prev) earliestByUser.set(r.trackedUserId, r.sentAt);
    }

    const userIds = Array.from(earliestByUser.keys());
    const events = await this.prisma.event.findMany({
      where: {
        projectId,
        trackedUserId: { in: userIds },
        name: { in: conversionNames },
      },
      select: { trackedUserId: true, occurredAt: true },
    });

    const converted = new Set<string>();
    for (const e of events) {
      const earliest = earliestByUser.get(e.trackedUserId);
      if (!earliest) continue;
      const window = DateTime.fromJSDate(earliest)
        .plus({ days: CONVERSION_ATTRIBUTION_DAYS })
        .toJSDate();
      if (e.occurredAt >= earliest && e.occurredAt < window) {
        converted.add(e.trackedUserId);
      }
    }
    return converted.size;
  }

  /**
   * Phase-3 A/B split: returns the standard BenchmarksResult shape per
   * `generation_strategy` value. Used by the strategy-comparison admin page
   * to side-by-side compare `per_user_sonnet` (control) against
   * `cohort_with_opener` (treatment).
   *
   * Strategies with zero sends in the range still appear in `byStrategy` —
   * the UI uses sample-size sufficiency to decide what to render. (A zero
   * row is more informative than a missing key.)
   */
  /**
   * Per-variant aggregation of EmailSendLog rows for the A/B subject-line
   * feature (Phase 4 #2). Rows whose subject_variant is NULL (no A/B test
   * was running for that draft — trial/startup founders) are excluded so
   * the open rate isn't diluted by non-experiment sends.
   *
   * "Open rate" denominator: sent + delivered + opened + clicked (i.e. the
   * total emails that left the door, minus bounces/complaints). This matches
   * the convention used by `forProject` above. "Opened" includes the
   * `clicked` status since a click is a stricter signal than an open.
   */
  async subjectAbSummary(projectId: string, range: BenchmarkRange): Promise<SubjectAbSummary> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timezone: true },
    });
    const { from, to } = this.resolveRange(range, project.timezone);

    const rows = await this.prisma.emailSendLog.groupBy({
      by: ['subjectVariant', 'status'],
      where: {
        projectId,
        sentAt: { gte: from, lt: to },
        subjectVariant: { not: null },
      },
      _count: true,
    });

    const buildArm = (): SubjectAbArm => ({
      sent: 0,
      opened: 0,
      bounced: 0,
      total: 0,
      openRate: null,
    });
    const a = buildArm();
    const b = buildArm();

    for (const row of rows) {
      const arm = row.subjectVariant === 'B' ? b : a;
      const n = row._count ?? 0;
      arm.total += n;
      if (row.status === 'bounced' || row.status === 'complained') {
        arm.bounced += n;
      } else if (row.status === 'opened' || row.status === 'clicked') {
        arm.opened += n;
      } else {
        arm.sent += n;
      }
    }

    // Open-rate denominator = arm.total - bounced (only count emails that
    // actually had a chance to be opened). Render as null when sample is
    // too thin to be meaningful — UI hides the rate until there's signal.
    const computeRate = (arm: SubjectAbArm): number | null => {
      const denom = arm.total - arm.bounced;
      if (denom < 10) return null;
      return Math.round((arm.opened / denom) * 1000) / 10; // 0.0–100.0
    };
    a.openRate = computeRate(a);
    b.openRate = computeRate(b);

    // Winner only declared when BOTH arms have rates and the gap is
    // > 2 percentage points (rough sanity check; not a chi-square test).
    let winner: 'A' | 'B' | 'tie' | null = null;
    if (a.openRate !== null && b.openRate !== null) {
      const gap = b.openRate - a.openRate;
      if (Math.abs(gap) < 2) winner = 'tie';
      else winner = gap > 0 ? 'B' : 'A';
    }

    return {
      range,
      from: from.toISOString(),
      to: to.toISOString(),
      variantA: a,
      variantB: b,
      winner,
    };
  }

  async forProjectByStrategy(
    projectId: string,
    range: BenchmarkRange,
  ): Promise<BenchmarksByStrategyResult> {
    const results = await Promise.all(
      DRAFT_GENERATION_STRATEGIES.map(async (strategy) => {
        const r = await this.forProject(projectId, range, strategy);
        return [strategy, r] as const;
      }),
    );

    const byStrategy = Object.fromEntries(results) as Record<
      DraftGenerationStrategy,
      BenchmarksResult
    >;

    // `from` and `to` are identical across arms by construction; lift them
    // up so the top-level matches the singleton `forProject` shape.
    const first = results[0]?.[1];
    return {
      range,
      from: first?.from ?? '',
      to: first?.to ?? '',
      byStrategy,
    };
  }

  /**
   * Per-project LLM cost summary for a given range. Sums the µUSD cost stored
   * on each `Draft` row at generation time (see DraftOrchestrator). Reports
   * total spend, draft count, median per-draft cost, and the cache hit ratio
   * (cached read tokens / total input tokens) — the latter being the Phase-1
   * primary measurement for the prompt-caching rollout.
   *
   * All values nullable when the range has zero drafts; UI surfaces "—" then.
   */
  async costForProject(projectId: string, range: BenchmarkRange): Promise<CostSummary> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timezone: true },
    });
    const { from, to } = this.resolveRange(range, project.timezone);

    const drafts = await this.prisma.draft.findMany({
      where: {
        projectId,
        createdAt: { gte: from, lt: to },
        llmCostMicroUsd: { not: null },
      },
      select: {
        llmCostMicroUsd: true,
        llmInputTokens: true,
        llmCachedInputTokens: true,
        llmOutputTokens: true,
        llmModel: true,
      },
    });

    // Phase-2 cohort path: the Sonnet "cohort body" cost lives on `cohort_drafts`,
    // NOT on `drafts` (per-recipient Drafts in cohort mode carry only the Haiku
    // opener cost). Sum the cohort rows in the same range so the total covers
    // both layers — otherwise the cost meter undercounts.
    const cohortDrafts = await this.prisma.cohortDraft.findMany({
      where: {
        projectId,
        generatedAt: { gte: from, lt: to },
      },
      select: {
        llmCostMicroUsd: true,
        llmInputTokens: true,
        llmCachedInputTokens: true,
        llmOutputTokens: true,
        llmModel: true,
      },
    });

    if (drafts.length === 0 && cohortDrafts.length === 0) {
      return {
        range,
        from: from.toISOString(),
        to: to.toISOString(),
        draftsCount: 0,
        totalCostMicroUsd: 0,
        medianCostMicroUsd: null,
        cacheHitRatio: null,
        totalInputTokens: 0,
        totalCachedInputTokens: 0,
        totalOutputTokens: 0,
        modelsUsed: [],
      };
    }

    // Per-recipient Draft costs (per_user_*, plus Haiku openers under cohort_with_opener).
    const draftCosts = drafts.map((d) => d.llmCostMicroUsd).filter((v): v is number => v !== null);
    // Per-cohort body costs (Sonnet under cohort_only / cohort_with_opener).
    const cohortCosts = cohortDrafts.map((c) => c.llmCostMicroUsd);

    const allCosts = [...draftCosts, ...cohortCosts].sort((a, b) => a - b);
    const totalCostMicroUsd = allCosts.reduce((s, c) => s + c, 0);
    const medianCostMicroUsd = allCosts[Math.floor(allCosts.length / 2)] ?? null;

    const totalInputTokens =
      drafts.reduce((s, d) => s + (d.llmInputTokens ?? 0), 0) +
      cohortDrafts.reduce((s, c) => s + c.llmInputTokens, 0);
    const totalCachedInputTokens =
      drafts.reduce((s, d) => s + (d.llmCachedInputTokens ?? 0), 0) +
      cohortDrafts.reduce((s, c) => s + c.llmCachedInputTokens, 0);
    const totalOutputTokens =
      drafts.reduce((s, d) => s + (d.llmOutputTokens ?? 0), 0) +
      cohortDrafts.reduce((s, c) => s + c.llmOutputTokens, 0);

    // Cache hit ratio: cached reads / (input + cached). When everything's per-user-sonnet
    // and the prefix is small, this will be 0 (Phase-1 finding). When cohort kicks in,
    // expect this to rise as the cohort body's cached prefix gets reused.
    const cacheDenom = totalInputTokens + totalCachedInputTokens;
    const cacheHitRatio = cacheDenom > 0 ? totalCachedInputTokens / cacheDenom : null;

    const modelsUsed = Array.from(
      new Set([...drafts.map((d) => d.llmModel), ...cohortDrafts.map((c) => c.llmModel)]).values(),
    )
      .filter((m): m is string => m !== null)
      .sort();

    return {
      range,
      from: from.toISOString(),
      to: to.toISOString(),
      draftsCount: drafts.length + cohortDrafts.length,
      totalCostMicroUsd,
      medianCostMicroUsd,
      cacheHitRatio,
      totalInputTokens,
      totalCachedInputTokens,
      totalOutputTokens,
      modelsUsed,
    };
  }

  private resolveRange(range: BenchmarkRange, tz: string): { from: Date; to: Date } {
    const now = DateTime.utc();
    const to = now.toJSDate();
    if (range === 'mtd') {
      const localNow = now.setZone(tz);
      return { from: localNow.startOf('month').toUTC().toJSDate(), to };
    }
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
    return { from: now.minus({ days }).toJSDate(), to };
  }
}

function rateOrNull(numerator: number, denominator: number): number | null {
  if (denominator < MIN_SAMPLES_FOR_RATES) return null;
  return numerator / denominator;
}
