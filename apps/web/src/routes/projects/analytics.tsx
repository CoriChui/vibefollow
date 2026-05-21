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
  /** Optional dim sub-line under the value. Accepts ReactNode so the
   *  caller can pass either descriptive copy ("0 hard bounces · …")
   *  or a `<Skeleton>` placeholder while data is loading. */
  sub?: React.ReactNode;
  /** When set, switches the headline color from teal to a status tone. */
  tone?: 'teal' | 'mustard' | 'rust';
  /** When true, renders the card with reduced padding + a smaller
   *  headline number so it fits inside a modal/overlay without
   *  blowing out the layout (used by AnalyticsOverlay). */
  compact?: boolean;
}

const TONE_TEXT_CLASS: Record<NonNullable<MetricCardProps['tone']>, string> = {
  teal: 'text-teal-deep',
  mustard: 'text-mustard',
  rust: 'text-rust',
};

export function MetricCard({ label, value, sub, tone = 'teal', compact = false }: MetricCardProps) {
  return (
    <Card variant="paper" className={compact ? 'p-4 space-y-1.5 h-full' : 'p-6 space-y-2 h-full'}>
      <Eyebrow tone="teal" prefix="none" className="text-[11px] md:text-[10px]">
        {label}
      </Eyebrow>
      <div
        className={`font-serif font-bold leading-none [font-variation-settings:'opsz'_48,'SOFT'_0] ${TONE_TEXT_CLASS[tone]}`}
        // Larger axis-style number on mobile, matching the M3 plan's
        // "increase Recharts axis + tooltip font sizes at <md for
        // readability" guidance applied to our single-canvas metric.
        // Inside the modal (compact) we drop to 28px so three cards
        // fit comfortably on a row without the number running off.
        style={{ fontSize: compact ? '28px' : '56px' }}
        aria-label={`${label}: ${typeof value === 'string' ? value : ''}`}
      >
        {value}
      </div>
      {sub && (
        <p
          className={
            compact
              ? 'text-[11px] text-charcoal-soft'
              : 'text-[13px] md:text-[12px] text-charcoal-soft'
          }
        >
          {sub}
        </p>
      )}
    </Card>
  );
}

/**
 * SlimHead — the inline-mode replacement for SectionHead. The full
 * SectionHead is a page-level header with a serif h1-class heading
 * that overwhelms the modal; SlimHead drops to eyebrow + small h3 +
 * one-line sub, so each section sits cleanly inside the overlay.
 */
function SlimHead({ eyebrow, title, sub }: { eyebrow: string; title: string; sub?: string }) {
  return (
    <div>
      <Eyebrow tone="teal" prefix="none" className="mb-1.5">
        {eyebrow}
      </Eyebrow>
      <h3 className="font-serif font-bold text-[18px] leading-tight tracking-[-0.02em] text-charcoal">
        {title}
      </h3>
      {sub && <p className="mt-1 text-[12px] text-charcoal-soft leading-snug">{sub}</p>}
    </div>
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

/**
 * Skeleton for `<MetricCard>` — pixel-identical to the rendered card.
 *
 * Each placeholder bar lives inside a container whose classes mirror
 * the real element's font-size + line-height. With `h-[1em]` on the
 * bar, the bar always equals the rendered text's line-box, so swapping
 * skeleton → loaded never shifts vertical layout.
 *
 * Props:
 *   compact   — pass when used inside the analytics modal
 *               (mirrors `<MetricCard compact>`)
 *   hasSub    — false for MTD cards (no sub-line on the rendered
 *               variant). Defaults to true.
 */
export function MetricCardSkeleton({
  compact = false,
  hasSub = true,
}: { compact?: boolean; hasSub?: boolean } = {}) {
  return (
    <Card variant="paper" className={compact ? 'p-4 space-y-1.5 h-full' : 'p-6 space-y-2 h-full'}>
      <div className="inline-flex items-center font-mono text-[11px] md:text-[10px] uppercase tracking-[0.22em]">
        <Skeleton className={compact ? 'h-[1em] w-16' : 'h-[1em] w-24'} />
      </div>
      <div
        className="font-serif font-bold leading-none"
        style={{ fontSize: compact ? '28px' : '56px' }}
      >
        <Skeleton className={compact ? 'h-[1em] w-1/2' : 'h-[1em] w-3/4'} />
      </div>
      {hasSub && (
        <div className={compact ? 'text-[11px]' : 'text-[13px] md:text-[12px]'}>
          <Skeleton className="h-[1em] w-2/3" />
        </div>
      )}
    </Card>
  );
}

// (The standalone `AnalyticsSkeleton` was removed on 2026-05-21 once
// `AnalyticsBody` started rendering the full chrome unconditionally
// and slotting `<Skeleton>` bars into the individual value/sub
// containers. The page never renders a separate skeleton tree any
// more — the chrome IS the skeleton.)

interface AnalyticsBodyProps {
  /** When true, the body skips the page-level outer padding and the
   *  big SectionHead — it's being embedded inline (e.g. as a
   *  collapsible section on the dashboard). */
  inline?: boolean;
}

export function AnalyticsBody({ inline = false }: AnalyticsBodyProps = {}) {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [usage, setUsage] = useState<MonthlyUsage | null>(null);
  const [cost, setCost] = useState<CostSummary | null>(null);
  const [subjectAb, setSubjectAb] = useState<SubjectAbSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  // Skeleton bar that fills exactly one line of its parent text. Used
  // as a value/sub placeholder so the rendered chrome (labels,
  // eyebrows, section heads) stays put and only the dynamic numbers
  // and dynamic sub-lines are skeletonised while data loads.
  const ValueSkeleton = (
    <Skeleton aria-label="Loading value" className="inline-block h-[1em] w-16 align-middle" />
  );
  const SubSkeleton = <Skeleton className="h-[1em] w-2/3" />;

  const safeNum = (n: number | undefined | null) =>
    typeof n === 'number' && Number.isFinite(n) ? n : 0;

  return (
    <div
      className={
        inline ? 'space-y-6' : 'py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-8 md:space-y-10'
      }
    >
      {!inline && (
        <SectionHead
          eyebrow="Analytics"
          heading={
            <>
              Month-to-date <em>performance</em>
            </>
          }
          sub={usage ? `Reporting period: ${usage.yearMonth}.` : undefined}
        />
      )}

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
          at md+ it falls back to a flat grid.
          Rendered unconditionally so the eyebrow labels stay visible
          while data is loading — only the values become Skeleton bars. */}
      <ChartCarousel ariaLabel="Month-to-date snapshot">
        {[
          <MetricCard
            key="emails-sent"
            label="Emails sent (MTD)"
            value={usage ? safeNum(usage.emailsSent).toLocaleString() : ValueSkeleton}
            compact={inline}
          />,
          <MetricCard
            key="drafts-queued"
            label="Drafts queued (MTD)"
            value={usage ? safeNum(usage.draftsQueued).toLocaleString() : ValueSkeleton}
            compact={inline}
          />,
          <MetricCard
            key="replies-received"
            label="Replies received (MTD)"
            value={usage ? safeNum(usage.repliesReceived).toLocaleString() : ValueSkeleton}
            compact={inline}
          />,
        ]}
      </ChartCarousel>

      {/* Sender quality — section chrome (eyebrow + heading + sub)
          stays put through loading; only the per-card value + sub are
          skeletonised. */}
      {(loading || usage?.senderQuality) && (
        <section className={inline ? 'space-y-3' : 'space-y-4'}>
          {inline ? (
            <SlimHead
              eyebrow="Sender quality"
              title="Inbox reputation"
              sub="Provider-level signals — above the warning band puts your domain at risk."
            />
          ) : (
            <SectionHead
              eyebrow="Sender quality"
              heading="Inbox reputation"
              sub="Provider-level signals — values above the warning band put your domain at risk of throttling."
            />
          )}
          {(() => {
            const sq = usage?.senderQuality;
            const totalSends = safeNum(usage?.emailsSent);
            // Below the sample-size threshold, individual bounces swing rates
            // dramatically (1 bounce in 1 send = "100%"). Suppress the rate
            // values + tone in that regime and surface a calibration note
            // rather than alarming the founder during their first test sends.
            const insufficient = totalSends < SENDER_QUALITY_MIN_SAMPLES;
            const bRate = !sq ? 'teal' : insufficient ? 'teal' : bounceTone(sq.bounceRate);
            const cRate = !sq ? 'teal' : insufficient ? 'teal' : complaintTone(sq.complaintRate);
            const compositeTone =
              !sq || insufficient || (bRate === 'teal' && cRate === 'teal')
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
                    value={sq ? formatRate(sq.bounceRate) : ValueSkeleton}
                    sub={
                      sq
                        ? `${sq.bouncedCount} hard bounces · target < 2%${calibratingNote}`
                        : SubSkeleton
                    }
                    tone={bRate}
                    compact={inline}
                  />,
                  <MetricCard
                    key="complaint-rate"
                    label="Complaint rate"
                    value={sq ? formatRate(sq.complaintRate) : ValueSkeleton}
                    sub={
                      sq
                        ? `${sq.complainedCount} spam reports · target < 0.05%${calibratingNote}`
                        : SubSkeleton
                    }
                    tone={cRate}
                    compact={inline}
                  />,
                  <MetricCard
                    key="sender-health"
                    label="Sender health"
                    value={sq ? compositeLabel : ValueSkeleton}
                    sub={
                      !sq
                        ? SubSkeleton
                        : insufficient
                          ? `Composite verdict activates after ${SENDER_QUALITY_MIN_SAMPLES.toLocaleString()} sends`
                          : compositeTone === 'rust'
                            ? 'Pause sends and investigate before deliverability drops further'
                            : compositeTone === 'mustard'
                              ? 'Monitor and tighten send criteria if it climbs'
                              : 'Both metrics inside target — no action needed'
                    }
                    tone={compositeTone}
                    compact={inline}
                  />,
                ]}
              </ChartCarousel>
            );
          })()}
        </section>
      )}

      {/* Cost meter — Phase-1 of cohort-based-draft-generation plan.
          Surfaces LLM spend + cache hit rate so the founder (and we) can see
          the impact of prompt caching before any cohort-level work lands.
          Section chrome stays through loading; per-card values+subs are
          skeletonised until `cost` arrives. */}
      {(loading || cost) && (
        <section className={inline ? 'space-y-3' : 'space-y-4'}>
          {inline ? (
            <SlimHead
              eyebrow="AI cost"
              title="Draft generation cost"
              sub="LLM spend on Anthropic. Higher cache reuse is cheaper."
            />
          ) : (
            <SectionHead
              eyebrow="AI cost"
              heading="Draft generation cost"
              sub="LLM spend on Anthropic for autopilot drafts this period. Cache hit rate shows how much of the prompt is reused across drafts — higher is cheaper."
            />
          )}
          <ChartCarousel ariaLabel="AI cost metrics">
            {[
              <MetricCard
                key="total-spend"
                label="Total spend (MTD)"
                value={cost ? formatMicroUsd(cost.totalCostMicroUsd) : ValueSkeleton}
                sub={
                  !cost
                    ? SubSkeleton
                    : cost.draftsCount > 0
                      ? `${cost.draftsCount.toLocaleString()} draft${cost.draftsCount === 1 ? '' : 's'}`
                      : 'No drafts generated yet'
                }
                compact={inline}
              />,
              <MetricCard
                key="median-per-draft"
                label="Median per draft"
                value={
                  !cost
                    ? ValueSkeleton
                    : cost.medianCostMicroUsd !== null
                      ? formatMicroUsd(cost.medianCostMicroUsd)
                      : '—'
                }
                sub={
                  !cost
                    ? SubSkeleton
                    : cost.medianCostMicroUsd !== null
                      ? 'Median cost across all drafts in range'
                      : 'Needs ≥1 draft to compute'
                }
                compact={inline}
              />,
              <MetricCard
                key="prompt-reuse"
                label="Prompt reuse"
                value={
                  !cost
                    ? ValueSkeleton
                    : cost.cacheHitRatio !== null
                      ? `${(cost.cacheHitRatio * 100).toFixed(1)}%`
                      : '—'
                }
                sub={
                  !cost
                    ? SubSkeleton
                    : cost.cacheHitRatio !== null
                      ? 'Share of prompt tokens served from cache. Climbs as cohorts mature.'
                      : 'No tokens recorded yet'
                }
                tone="teal"
                compact={inline}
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

/**
 * Route-level Analytics wrapper.
 *
 * As of 2026-05-21 the dashboard owns the canonical analytics surface
 * via `AnalyticsChip` (top of the home page) + `AnalyticsOverlay`
 * (Radix Dialog full-screen sheet). The dedicated /analytics route
 * was retired. This component is kept as a thin wrapper so any deep
 * links land on the same content, and so existing imports continue
 * to compile.
 *
 * The wrapper registers the `analytics` chat context so the chat
 * assistant has the right page-context on this route; the dashboard
 * embed does NOT set the analytics context (it uses 'queue').
 */
export function Analytics() {
  const [, setChatContext] = useChatContext();
  useEffect(() => {
    setChatContext({ kind: 'analytics' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);
  return <AnalyticsBody />;
}
