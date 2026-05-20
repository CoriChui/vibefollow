// Analytics route — mid-century redesign. Data hooks unchanged.
import { useEffect, useState } from 'react';
import { useChatContext } from '@/lib/chat-context';
import { DateTime } from 'luxon';
import { getMonthlyUsage, type MonthlyUsage } from '@/lib/usage-client';
import {
  getCostSummary,
  getSubjectAbSummary,
  type CostSummary,
  type SubjectAbSummary,
} from '@/lib/benchmarks-client';
import { formatInClientZone } from '@/lib/date-utils';
import { Card } from '@/components/ui/card';
import { SectionHead } from '@/components/ui/section-head';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Skeleton } from '@/components/ui/skeleton';
import { ChartCarousel } from '@/components/mobile/chart-carousel';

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
    <Card variant="paper" className="p-6 space-y-2 h-full">
      <Eyebrow tone="teal" prefix="none" className="text-[11px] md:text-[10px]">
        {label}
      </Eyebrow>
      <div
        className={`font-serif font-bold leading-none [font-variation-settings:'opsz'_48,'SOFT'_0] ${TONE_TEXT_CLASS[tone]}`}
        // Larger axis-style number on mobile, matching the M3 plan's
        // "increase Recharts axis + tooltip font sizes at <md for
        // readability" guidance applied to our single-canvas metric.
        style={{ fontSize: '56px' }}
        aria-label={`${label}: ${typeof value === 'string' ? value : ''}`}
      >
        {value}
      </div>
      {sub && <p className="text-[13px] md:text-[12px] text-charcoal-soft">{sub}</p>}
    </Card>
  );
}

/**
 * Below this volume, the composite Sender Health verdict and the rate-card
 * tones (red / yellow) lean on a denominator too small to score against the
 * 2% bounce and 0.05% complaint targets. We still SHOW the rate value and
 * raw count — those are honest data — we just suppress the colour-coded
 * verdict so a single bounce on a test batch doesn't read as "At risk".
 * ESP guidance (Postmark, SES, Mailgun) calibrates at ≥1k sends; 200 is a
 * pragmatic compromise reachable inside a normal first month.
 */
const SENDER_QUALITY_MIN_SAMPLES = 200;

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

function AnalyticsSkeleton() {
  return (
    <div
      className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-8 md:space-y-10"
      aria-busy="true"
      aria-label="Loading analytics"
    >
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

      {/* MTD metric cards — 3 across (the duplicate hero StatBlock row above
          this in the loaded layout was removed; skeleton matches). */}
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
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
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
  const [subjectAb, setSubjectAb] = useState<SubjectAbSummary | null>(null);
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

    Promise.all([
      getMonthlyUsage(projectId),
      getCostSummary(projectId, 'mtd'),
      getSubjectAbSummary(projectId, '30d').catch(() => null),
    ])
      .then(([usageData, costData, abData]) => {
        setUsage(usageData);
        setCost(costData);
        setSubjectAb(abData);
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
    <div className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-8 md:space-y-10">
      <SectionHead
        eyebrow="Analytics"
        heading={
          <>
            Month-to-date <em>performance</em>
          </>
        }
        sub={usage ? `Reporting period: ${usage.yearMonth}.` : undefined}
      />

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {/* MTD snapshot — single canvas; the big card trio above this used to
          duplicate these same numbers and was cut as visual redundancy.
          "Pipeline influenced" was a dash with no definition — removed
          until there's a real attribution model behind it.
          At <md each metric becomes its own snap-point page in the
          ChartCarousel ("one chart per screen" per the M3 plan §5.6);
          at md+ it falls back to a flat grid. */}
      {usage && (
        <ChartCarousel ariaLabel="Month-to-date snapshot">
          {[
            <MetricCard
              key="emails-sent"
              label="Emails sent (MTD)"
              value={safeNum(usage.emailsSent).toLocaleString()}
            />,
            <MetricCard
              key="drafts-queued"
              label="Drafts queued (MTD)"
              value={safeNum(usage.draftsQueued).toLocaleString()}
            />,
            <MetricCard
              key="replies-received"
              label="Replies received (MTD)"
              value={safeNum(usage.repliesReceived).toLocaleString()}
            />,
          ]}
        </ChartCarousel>
      )}

      {/* Sender quality */}
      {usage?.senderQuality && (
        <section className="space-y-4">
          <SectionHead
            eyebrow="Sender quality"
            heading="Inbox reputation"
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
            const calibratingNote = insufficient
              ? ` · calibrating below ${SENDER_QUALITY_MIN_SAMPLES.toLocaleString()} sends`
              : '';
            return (
              <ChartCarousel ariaLabel="Sender quality metrics">
                {[
                  <MetricCard
                    key="bounce-rate"
                    label="Bounce rate"
                    value={formatRate(sq.bounceRate)}
                    sub={`${sq.bouncedCount} hard bounces · target < 2%${calibratingNote}`}
                    tone={bRate}
                  />,
                  <MetricCard
                    key="complaint-rate"
                    label="Complaint rate"
                    value={formatRate(sq.complaintRate)}
                    sub={`${sq.complainedCount} spam reports · target < 0.05%${calibratingNote}`}
                    tone={cRate}
                  />,
                  <MetricCard
                    key="sender-health"
                    label="Sender health"
                    value={compositeLabel}
                    sub={
                      insufficient
                        ? `Composite verdict activates after ${SENDER_QUALITY_MIN_SAMPLES.toLocaleString()} sends`
                        : compositeTone === 'rust'
                          ? 'Pause sends and investigate before deliverability drops further'
                          : compositeTone === 'mustard'
                            ? 'Monitor and tighten send criteria if it climbs'
                            : 'Both metrics inside target — no action needed'
                    }
                    tone={compositeTone}
                  />,
                ]}
              </ChartCarousel>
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
            eyebrow="AI cost"
            heading="Draft generation cost"
            sub="LLM spend on Anthropic for autopilot drafts this period. Cache hit rate shows how much of the prompt is reused across drafts — higher is cheaper."
          />
          <ChartCarousel ariaLabel="AI cost metrics">
            {[
              <MetricCard
                key="total-spend"
                label="Total spend (MTD)"
                value={formatMicroUsd(cost.totalCostMicroUsd)}
                sub={
                  cost.draftsCount > 0
                    ? `${cost.draftsCount.toLocaleString()} draft${cost.draftsCount === 1 ? '' : 's'}`
                    : 'No drafts generated yet'
                }
              />,
              <MetricCard
                key="median-per-draft"
                label="Median per draft"
                value={
                  cost.medianCostMicroUsd !== null ? formatMicroUsd(cost.medianCostMicroUsd) : '—'
                }
                sub={
                  cost.medianCostMicroUsd !== null
                    ? 'Median cost across all drafts in range'
                    : 'Needs ≥1 draft to compute'
                }
              />,
              <MetricCard
                key="prompt-reuse"
                label="Prompt reuse"
                value={
                  cost.cacheHitRatio !== null ? `${(cost.cacheHitRatio * 100).toFixed(1)}%` : '—'
                }
                sub={
                  cost.cacheHitRatio !== null
                    ? 'Share of prompt tokens served from cache. Climbs as cohorts mature.'
                    : 'No tokens recorded yet'
                }
                tone="teal"
              />,
            ]}
          </ChartCarousel>
        </section>
      )}

      <SubjectAbPanel data={subjectAb} />

      {usage?.recomputedAt && (
        <p className="text-xs text-charcoal-soft font-mono">
          Last updated:{' '}
          {formatInClientZone(DateTime.fromISO(usage.recomputedAt, { zone: 'UTC' }), CLIENT_TZ)}
        </p>
      )}
    </div>
  );
}

// ── Subject A/B panel ────────────────────────────────────────────────────────

function SubjectAbPanel({ data }: { data: SubjectAbSummary | null }) {
  // Hide entirely when feature isn't running (no A/B sends in window).
  if (!data) return null;
  const aHasData = data.variantA.total > 0;
  const bHasData = data.variantB.total > 0;
  if (!aHasData && !bHasData) return null;

  function fmtRate(r: number | null): string {
    return r === null ? '—' : `${r.toFixed(1)}%`;
  }

  function winnerLabel(): { text: string; tone: 'teal' | 'rust' | 'mustard' } {
    if (data!.winner === 'A') return { text: 'Variant A winning', tone: 'teal' };
    if (data!.winner === 'B') return { text: 'Variant B winning', tone: 'teal' };
    if (data!.winner === 'tie') return { text: 'Statistical tie', tone: 'mustard' };
    return { text: 'Gathering signal…', tone: 'mustard' };
  }
  const w = winnerLabel();

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <Eyebrow tone="rust" prefix="none" className="mb-2">
            Subject A/B (30d)
          </Eyebrow>
          <h3 className="font-serif font-bold text-[24px] leading-none tracking-[-0.02em]">
            Which subject opens?
          </h3>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill text-[11px] font-medium uppercase tracking-wide border-[1.5px] ${
            w.tone === 'teal'
              ? 'text-teal-deep border-teal bg-teal/10'
              : 'text-rust border-rust bg-orange/10'
          }`}
        >
          {w.text}
        </span>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {(['A', 'B'] as const).map((key) => {
          const arm = key === 'A' ? data.variantA : data.variantB;
          const isWinner = data.winner === key;
          return (
            <Card
              key={key}
              variant="paper"
              className={`p-6 space-y-3 ${isWinner ? 'border-charcoal shadow-sm' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <Eyebrow tone={isWinner ? 'teal' : 'rust'} prefix="none">
                  Variant {key}
                </Eyebrow>
                {isWinner && (
                  <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-teal-deep">
                    Winner
                  </span>
                )}
              </div>
              <div className="font-serif font-bold text-[40px] leading-none tracking-[-0.02em]">
                {fmtRate(arm.openRate)}
              </div>
              <div className="grid grid-cols-3 gap-2 text-[12px] font-mono uppercase tracking-[0.12em] text-charcoal-soft pt-2 border-t-[1px] border-line">
                <div>
                  <div>Sent</div>
                  <div className="text-charcoal font-sans text-[14px] mt-0.5">
                    {arm.total.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div>Opened</div>
                  <div className="text-charcoal font-sans text-[14px] mt-0.5">
                    {arm.opened.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div>Bounced</div>
                  <div className="text-charcoal font-sans text-[14px] mt-0.5">
                    {arm.bounced.toLocaleString()}
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
        Open rate = opens / (sent − bounced). Winner declared with &gt;2pp gap and ≥10 emails per
        variant.
      </p>
    </section>
  );
}
