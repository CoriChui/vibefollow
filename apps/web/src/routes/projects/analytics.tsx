// Analytics route — mid-century redesign. Data hooks unchanged.
import { useEffect, useState } from 'react';
import { useChatContext } from '@/lib/chat-context';
import { DateTime } from 'luxon';
import { getMonthlyUsage, type MonthlyUsage } from '@/lib/usage-client';
import { getCostSummary, type CostSummary } from '@/lib/benchmarks-client';
import { formatInClientZone } from '@/lib/date-utils';
import { Card } from '@/components/ui/card';
import { SectionHead } from '@/components/ui/section-head';
import { StatBlock } from '@/components/ui/stat-block';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Skeleton } from '@/components/ui/skeleton';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const CLIENT_TZ = 'UTC';

// Exported for reuse by /projects/dashboard composition (R16). Lifted-as-is —
// TODO(ui-primitive): if a third consumer appears, move this into
// `src/components/ui/metric-card.tsx` alongside the other primitives.
export interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  sub?: string;
  /** When set, switches the headline color from teal to a status tone. */
  tone?: 'teal' | 'mustard' | 'rust';
}

const TONE_TEXT_CLASS: Record<NonNullable<MetricCardProps['tone']>, string> = {
  teal: 'text-teal-deep',
  mustard: 'text-mustard',
  rust: 'text-rust',
};

export function MetricCard({ label, value, sub, tone = 'teal' }: MetricCardProps) {
  return (
    <Card variant="paper" className="p-6 space-y-2">
      <Eyebrow tone="teal" prefix="none" className="text-[10px]">
        {label}
      </Eyebrow>
      <div
        className={`font-serif font-bold leading-none [font-variation-settings:'opsz'_48,'SOFT'_0] ${TONE_TEXT_CLASS[tone]}`}
        style={{ fontSize: '48px' }}
        aria-label={`${label}: ${typeof value === 'string' ? value : ''}`}
      >
        {value}
      </div>
      {sub && <p className="text-[12px] text-charcoal-soft">{sub}</p>}
    </Card>
  );
}

/**
 * Below this volume, individual bounces or complaints can swing rates wildly
 * (1 bounce in 1 send = "100%"). Hide the rate and tone until we have enough
 * sends to make the percentage meaningful. Pulled from typical email-provider
 * dashboards (Postmark, SES) which similarly suppress quality scores below
 * a few dozen sends.
 */
const SENDER_QUALITY_MIN_SAMPLES = 50;

/** Format a 0-1 rate as a percentage with sensible precision. */
function formatRate(rate: number): string {
  if (rate === 0) return '0%';
  if (rate < 0.001) return '<0.1%';
  return `${(rate * 100).toFixed(rate < 0.01 ? 2 : 1)}%`;
}

/**
 * Sender-quality tone heuristics — calibrated to industry-standard thresholds.
 *
 *   Bounce:
 *     ≥ 5%   ⇒ rust   — SES suspension review threshold
 *     ≥ 2%   ⇒ mustard — domain reputation starts to slip
 *     <  2%  ⇒ teal
 *   Complaint:
 *     ≥ 0.1% ⇒ rust   — Postmark / SES throttle threshold
 *     ≥ 0.05% ⇒ mustard
 *     < 0.05% ⇒ teal
 *
 * Thresholds intentionally less aggressive than naive "1% bounce is bad" —
 * Postmark's published ceiling is ~10% before account review, SES escalates
 * at 5%. Founders shouldn't see "At risk" until they're actually at risk.
 */
function bounceTone(rate: number): MetricCardProps['tone'] {
  if (rate >= 0.05) return 'rust';
  if (rate >= 0.02) return 'mustard';
  return 'teal';
}

function complaintTone(rate: number): MetricCardProps['tone'] {
  if (rate >= 0.001) return 'rust';
  if (rate >= 0.0005) return 'mustard';
  return 'teal';
}

/**
 * Format µUSD (USD × 1,000,000) as a human dollar amount. Use the shortest form
 * that loses no significant information:
 *   ≥ $1.00 → 2 decimals ("$12.34")
 *   ≥ $0.01 → 4 decimals ("$0.0123") so per-draft costs are legible
 *   < $0.01 → "<$0.01"
 *   exactly 0 → "$0"
 */
function formatMicroUsd(micro: number): string {
  if (micro === 0) return '$0';
  const usd = micro / 1_000_000;
  if (usd >= 1) return `$${usd.toFixed(2)}`;
  if (usd >= 0.01) return `$${usd.toFixed(4)}`;
  return '<$0.01';
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded analytics layout: SectionHead, hero StatBlock row, MTD
// MetricCard grid (3 columns), sender quality (3 columns), AI cost (4 columns).

export function MetricCardSkeleton() {
  return (
    <Card variant="paper" className="p-6 space-y-2">
      <Skeleton className="h-[10px] w-24" />
      <Skeleton className="h-[48px] w-3/4" />
      <Skeleton className="h-[12px] w-2/3" />
    </Card>
  );
}

function HeroStatSkeleton() {
  return (
    <div className="space-y-1.5">
      <Skeleton className="h-[34px] w-24" />
      <Skeleton className="h-[11px] w-32" />
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="py-12 px-8 lg:px-12 space-y-10" aria-busy="true" aria-label="Loading analytics">
      {/* SectionHead */}
      <div className="flex items-end justify-between gap-8 mb-12">
        <div className="space-y-3">
          <Skeleton className="h-[12px] w-36" />
          <Skeleton className="h-[44px] w-[420px] max-w-full" />
        </div>
        <div className="space-y-1.5 max-w-[380px] w-full">
          <Skeleton className="h-[15px] w-3/4 ml-auto" />
        </div>
      </div>

      {/* Hero stat row — 4 StatBlocks separated by border lines */}
      <div className="flex gap-10 py-6 border-y-[1.5px] border-line">
        {Array.from({ length: 4 }).map((_, i) => (
          <HeroStatSkeleton key={i} />
        ))}
      </div>

      {/* MTD metric cards — 3 across */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <MetricCardSkeleton key={i} />
        ))}
      </div>

      {/* Sender quality */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-8 mb-12">
          <div className="space-y-3">
            <Skeleton className="h-[12px] w-40" />
            <Skeleton className="h-[44px] w-[360px] max-w-full" />
          </div>
          <div className="space-y-1.5 max-w-[380px] w-full">
            <Skeleton className="h-[15px] w-full ml-auto" />
            <Skeleton className="h-[15px] w-3/4 ml-auto" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <MetricCardSkeleton key={i} />
          ))}
        </div>
      </section>

      {/* AI cost */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-8 mb-12">
          <div className="space-y-3">
            <Skeleton className="h-[12px] w-32" />
            <Skeleton className="h-[44px] w-[400px] max-w-full" />
          </div>
          <div className="space-y-1.5 max-w-[380px] w-full">
            <Skeleton className="h-[15px] w-full ml-auto" />
            <Skeleton className="h-[15px] w-3/4 ml-auto" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <MetricCardSkeleton key={i} />
          ))}
        </div>
      </section>
    </div>
  );
}

export function Analytics() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [usage, setUsage] = useState<MonthlyUsage | null>(null);
  const [cost, setCost] = useState<CostSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setChatContext] = useChatContext();

  useEffect(() => {
    setChatContext({ kind: 'analytics' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected. Go to Projects and select one.');
      return;
    }

    Promise.all([getMonthlyUsage(projectId), getCostSummary(projectId, 'mtd')])
      .then(([usageData, costData]) => {
        setUsage(usageData);
        setCost(costData);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load analytics');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [projectId]);

  if (loading) {
    return <AnalyticsSkeleton />;
  }

  const safeNum = (n: number | undefined | null) =>
    typeof n === 'number' && Number.isFinite(n) ? n : 0;

  return (
    <div className="py-12 px-8 lg:px-12 space-y-10">
      <SectionHead
        eyebrow="§ 04 — Analytics"
        heading={
          <>
            Month-to-date <em>performance.</em>
          </>
        }
        sub={usage ? `Reporting period: ${usage.yearMonth}.` : undefined}
      />

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {/* Hero stat row */}
      {usage && (
        <div className="flex gap-10 py-6 border-y-[1.5px] border-line">
          <StatBlock value={safeNum(usage.emailsSent).toLocaleString()} label="Emails sent · MTD" />
          <StatBlock
            value={safeNum(usage.draftsQueued).toLocaleString()}
            label="Drafts queued · MTD"
          />
          <StatBlock
            value={safeNum(usage.repliesReceived).toLocaleString()}
            label="Replies received · MTD"
          />
          {/* Pipeline influenced — not in API; render dash */}
          <StatBlock value="—" label="Pipeline influenced" />
        </div>
      )}

      {/* Metric cards grid */}
      {usage && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <MetricCard
            label="Emails sent (MTD)"
            value={safeNum(usage.emailsSent).toLocaleString()}
          />
          <MetricCard
            label="Drafts queued (MTD)"
            value={safeNum(usage.draftsQueued).toLocaleString()}
          />
          <MetricCard
            label="Replies received (MTD)"
            value={safeNum(usage.repliesReceived).toLocaleString()}
          />
        </div>
      )}

      {/* Sender quality */}
      {usage?.senderQuality && (
        <section className="space-y-4">
          <SectionHead
            eyebrow="§ 04.2 — Sender quality"
            heading={
              <>
                Inbox <em>reputation.</em>
              </>
            }
            sub="Provider-level signals — values above the warning band put your domain at risk of throttling."
          />
          {(() => {
            const sq = usage.senderQuality;
            const totalSends = safeNum(usage.emailsSent);
            // Below the sample-size threshold, individual bounces swing rates
            // dramatically (1 bounce in 1 send = "100%"). Suppress the rate
            // values + tone in that regime and surface a calibration note
            // rather than alarming the founder during their first test sends.
            const insufficient = totalSends < SENDER_QUALITY_MIN_SAMPLES;
            const bRate = insufficient ? 'teal' : bounceTone(sq.bounceRate);
            const cRate = insufficient ? 'teal' : complaintTone(sq.complaintRate);
            const compositeTone =
              insufficient || (bRate === 'teal' && cRate === 'teal')
                ? 'teal'
                : bRate === 'rust' || cRate === 'rust'
                  ? 'rust'
                  : 'mustard';
            const compositeLabel = insufficient
              ? 'Calibrating'
              : compositeTone === 'rust'
                ? 'At risk'
                : compositeTone === 'mustard'
                  ? 'Watch'
                  : 'Healthy';
            const samplesNote = insufficient
              ? `Calibrating — needs ≥${SENDER_QUALITY_MIN_SAMPLES} sends to be meaningful`
              : null;
            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <MetricCard
                  label="Bounce rate"
                  value={insufficient ? '—' : formatRate(sq.bounceRate)}
                  sub={
                    samplesNote ?? `${sq.bouncedCount} hard bounces · target < 2% · escalates at 5%`
                  }
                  tone={bRate}
                />
                <MetricCard
                  label="Complaint rate"
                  value={insufficient ? '—' : formatRate(sq.complaintRate)}
                  sub={samplesNote ?? `${sq.complainedCount} spam reports · target < 0.05%`}
                  tone={cRate}
                />
                <MetricCard
                  label="Sender health"
                  value={compositeLabel}
                  sub={
                    insufficient
                      ? 'Composite scoring resumes after enough sends land'
                      : 'Composite of bounce + complaint thresholds'
                  }
                  tone={compositeTone}
                />
              </div>
            );
          })()}
        </section>
      )}

      {/* Cost meter — Phase-1 of cohort-based-draft-generation plan.
          Surfaces LLM spend + cache hit rate so the founder (and we) can see
          the impact of prompt caching before any cohort-level work lands. */}
      {cost && (
        <section className="space-y-4">
          <SectionHead
            eyebrow="§ 04.3 — AI cost"
            heading={
              <>
                Draft <em>generation cost.</em>
              </>
            }
            sub="LLM token spend on Anthropic for autopilot draft generation this period. Cache hit rate measures Phase-1 prompt-caching effectiveness — higher is cheaper."
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Total spend (MTD)"
              value={formatMicroUsd(cost.totalCostMicroUsd)}
              sub={
                cost.draftsCount > 0
                  ? `${cost.draftsCount.toLocaleString()} draft${cost.draftsCount === 1 ? '' : 's'}`
                  : 'No drafts generated yet'
              }
            />
            <MetricCard
              label="Median per draft"
              value={
                cost.medianCostMicroUsd !== null ? formatMicroUsd(cost.medianCostMicroUsd) : '—'
              }
              sub={
                cost.medianCostMicroUsd !== null
                  ? 'Median cost across all drafts in range'
                  : 'Needs ≥1 draft to compute'
              }
            />
            <MetricCard
              label="Cache hit rate"
              value={
                cost.cacheHitRatio !== null ? `${(cost.cacheHitRatio * 100).toFixed(1)}%` : '—'
              }
              sub={
                cost.cacheHitRatio !== null
                  ? cost.cacheHitRatio >= 0.85
                    ? 'Healthy — prompt cache active'
                    : cost.cacheHitRatio >= 0.5
                      ? 'Warming up'
                      : 'Low — cache may not be reused'
                  : 'No tokens recorded yet'
              }
              tone={
                cost.cacheHitRatio !== null
                  ? cost.cacheHitRatio >= 0.85
                    ? 'teal'
                    : cost.cacheHitRatio >= 0.5
                      ? 'mustard'
                      : 'rust'
                  : 'teal'
              }
            />
            <MetricCard
              label="Tokens (in + cached + out)"
              value={(
                cost.totalInputTokens +
                cost.totalCachedInputTokens +
                cost.totalOutputTokens
              ).toLocaleString()}
              sub={
                cost.modelsUsed.length > 0
                  ? `${cost.modelsUsed.join(', ')}`
                  : 'Awaiting first generation'
              }
            />
          </div>
        </section>
      )}

      {usage?.recomputedAt && (
        <p className="text-xs text-charcoal-soft font-mono">
          Last updated:{' '}
          {formatInClientZone(DateTime.fromISO(usage.recomputedAt, { zone: 'UTC' }), CLIENT_TZ)}
        </p>
      )}
    </div>
  );
}
