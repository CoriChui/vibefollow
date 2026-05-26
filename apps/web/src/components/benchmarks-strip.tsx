/**
 * BenchmarksStrip — top-of-Queue benchmark dashboard.
 *
 * Surfaces deliverability + engagement + conversion metrics for the active
 * project across a configurable time range (7d / 30d / 90d / MTD). Replaces
 * the standalone /projects/analytics page in the autonomous-first flow:
 * the founder lands on Queue, sees how their email is performing, then
 * dispositions individual drafts below. Numbers + draft list together.
 *
 * Tone calibration (rust = at risk, mustard = warning, teal = healthy) for
 * deliverability/bounce/complaint mirrors the thresholds documented on the
 * legacy analytics page (Postmark/SES industry-standard cutoffs).
 */
import { useEffect, useState } from 'react';
import { getBenchmarks, type Benchmarks, type BenchmarkRange } from '@/lib/benchmarks-client';
import { Skeleton } from '@/components/ui/skeleton';
import { readCache, writeCache } from '@/lib/route-cache';

function benchmarksCacheKey(projectId: string, range: BenchmarkRange): string {
  return `benchmarks.${projectId}.${range}`;
}

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const RANGES: { value: BenchmarkRange; label: string }[] = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
  { value: 'mtd', label: 'MTD' },
];

/**
 * Below this volume, a single bounce or complaint can swing the rate enough
 * to trip the 2% / 0.05% target on noise (1 complaint in 118 sends ≈ 0.85%
 * — well over the 0.05% target, but statistically meaningless). We keep
 * showing the percentage value so the founder isn't kept in the dark, but
 * force tone to neutral until the denominator is large enough for the
 * colour-coded verdict to mean something. Matches the threshold in
 * routes/projects/analytics.tsx for the same reason.
 */
const BENCHMARKS_TONE_MIN_SAMPLES = 200;

type Tone = 'teal' | 'mustard' | 'rust' | 'neutral';

const TONE_CLASS: Record<Tone, string> = {
  teal: 'text-teal-deep',
  mustard: 'text-mustard',
  rust: 'text-rust',
  neutral: 'text-charcoal',
};

function formatRate(rate: number | null): string {
  if (rate === null) return '—';
  if (rate === 0) return '0%';
  if (rate < 0.001) return '<0.1%';
  return `${(rate * 100).toFixed(rate < 0.01 ? 2 : 1)}%`;
}

function deliverabilityTone(rate: number | null): Tone {
  if (rate === null) return 'neutral';
  if (rate < 0.9) return 'rust';
  if (rate < 0.95) return 'mustard';
  return 'teal';
}

function bounceTone(rate: number | null): Tone {
  if (rate === null) return 'neutral';
  if (rate >= 0.05) return 'rust';
  if (rate >= 0.02) return 'mustard';
  return 'teal';
}

function complaintTone(rate: number | null): Tone {
  if (rate === null) return 'neutral';
  if (rate >= 0.001) return 'rust';
  if (rate >= 0.0005) return 'mustard';
  return 'teal';
}

interface MetricProps {
  label: string;
  value: string;
  sub?: string;
  tone?: Tone;
}

function Metric({ label, value, sub, tone = 'neutral' }: MetricProps) {
  return (
    <div className="flex-1 min-w-[120px] space-y-1.5">
      <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
        {label}
      </div>
      <div
        className={`font-serif font-bold leading-none [font-variation-settings:'opsz'_28] text-[28px] ${TONE_CLASS[tone]}`}
      >
        {value}
      </div>
      {sub && <div className="text-[11px] font-mono text-charcoal-soft">{sub}</div>}
    </div>
  );
}

// Loading variant of Metric — label stays real text (it's static copy),
// the value and sub line render as skeleton bars sized to the loaded
// numbers/captions so the layout doesn't reflow when data lands.
function MetricSkeleton({ label, subWidth }: { label: string; subWidth: string }) {
  return (
    <div className="flex-1 min-w-[120px] space-y-1.5">
      <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
        {label}
      </div>
      <Skeleton className="h-[28px] w-[88px]" />
      <Skeleton className={`h-[12px] ${subWidth}`} />
    </div>
  );
}

export function BenchmarksStrip() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [range, setRange] = useState<BenchmarkRange>('30d');
  // SWR-style seed: hydrate from the route cache so re-mounts and range
  // switches that we've seen before paint instantly. Loading flips true
  // only when the cache for this (projectId, range) tuple is cold —
  // otherwise the skeleton never replaces the cached numbers.
  const initialCached = projectId
    ? (readCache<Benchmarks>(benchmarksCacheKey(projectId, '30d')) ?? null)
    : null;
  const [data, setData] = useState<Benchmarks | null>(initialCached);
  const [loading, setLoading] = useState(initialCached === null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    const cached = readCache<Benchmarks>(benchmarksCacheKey(projectId, range));
    if (cached !== null) {
      setData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);
    let cancelled = false;
    void getBenchmarks(projectId, range)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        writeCache(benchmarksCacheKey(projectId, range), d);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load benchmarks');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, range]);

  if (!projectId) return null;

  return (
    <section
      aria-label="Project benchmarks"
      className="rounded-card border-[1.5px] border-charcoal bg-paper p-5 space-y-4"
    >
      {/* Header row: title + range selector */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
            Benchmarks
          </div>
          <div className="font-serif font-semibold text-[18px] text-charcoal mt-0.5">
            How your email is doing
          </div>
        </div>
        <div className="flex gap-1 border-[1.5px] border-charcoal rounded-pill bg-cream-warm p-0.5">
          {RANGES.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => setRange(r.value)}
              aria-pressed={range === r.value}
              className={[
                'px-3 py-1 rounded-pill text-[11px] font-mono uppercase tracking-[0.1em] transition-colors',
                range === r.value ? 'bg-charcoal text-cream' : 'text-charcoal hover:bg-cream-deep',
              ].join(' ')}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="text-[12px] font-mono text-rust" role="alert">
          {error}
        </p>
      )}

      {loading && !data && (
        <>
          {/* Primary engagement row — 5 metrics, skeletons for value + sub */}
          <div className="flex flex-wrap gap-x-8 gap-y-4">
            <MetricSkeleton label="Delivered" subWidth="w-[64px]" />
            <MetricSkeleton label="Open rate" subWidth="w-[76px]" />
            <MetricSkeleton label="Click rate" subWidth="w-[68px]" />
            <MetricSkeleton label="Reply rate" subWidth="w-[128px]" />
            <MetricSkeleton label="Conversion" subWidth="w-[124px]" />
          </div>
          <hr className="border-line" />
          {/* Health / volume row — 4 metrics */}
          <div className="flex flex-wrap gap-x-8 gap-y-4">
            <MetricSkeleton label="Bounce" subWidth="w-[80px]" />
            <MetricSkeleton label="Complaint" subWidth="w-[96px]" />
            <MetricSkeleton label="Sent (volume)" subWidth="w-[144px]" />
            <MetricSkeleton label="Replies" subWidth="w-[112px]" />
          </div>
          <p className="text-[10px] font-mono text-charcoal-soft pt-1">
            Conversion = unique recipients who fired a conversion-flagged key-action within 7 days
            of delivery.
          </p>
        </>
      )}

      {data &&
        (() => {
          const totalVolume =
            data.sent +
            data.delivered +
            data.opened +
            data.clicked +
            data.bounced +
            data.complained;
          const calibrating = totalVolume < BENCHMARKS_TONE_MIN_SAMPLES;
          const gatedTone = (t: Tone): Tone => (calibrating ? 'neutral' : t);
          return (
            <>
              {/* Primary engagement row */}
              <div className="flex flex-wrap gap-x-8 gap-y-4">
                <Metric
                  label="Delivered"
                  value={formatRate(data.deliverabilityRate)}
                  sub={`${data.delivered + data.opened + data.clicked} / ${data.delivered + data.opened + data.clicked + data.bounced + data.complained + data.sent}`}
                  tone={gatedTone(deliverabilityTone(data.deliverabilityRate))}
                />
                <Metric
                  label="Open rate"
                  value={formatRate(data.openRate)}
                  sub={`${data.opened + data.clicked} opened`}
                />
                <Metric
                  label="Click rate"
                  value={formatRate(data.clickRate)}
                  sub={`${data.clicked} clicks`}
                />
                <Metric
                  label="Reply rate"
                  value={formatRate(data.replyRate)}
                  sub={`${data.replied} replies · ${data.uniqueRecipients} recipients`}
                />
                <Metric
                  label="Conversion"
                  value={formatRate(data.conversionRate)}
                  sub={`${data.conversions} converted · 7d window`}
                  tone={gatedTone(
                    data.conversionRate !== null && data.conversionRate >= 0.05
                      ? 'teal'
                      : 'neutral',
                  )}
                />
              </div>

              <hr className="border-line" />

              {/* Health / volume row */}
              <div className="flex flex-wrap gap-x-8 gap-y-4">
                <Metric
                  label="Bounce"
                  value={formatRate(data.bounceRate)}
                  sub={`${data.bounced} bounces`}
                  tone={gatedTone(bounceTone(data.bounceRate))}
                />
                <Metric
                  label="Complaint"
                  value={formatRate(data.complaintRate)}
                  sub={`${data.complained} complaints`}
                  tone={gatedTone(complaintTone(data.complaintRate))}
                />
                <Metric
                  label="Sent (volume)"
                  value={totalVolume.toLocaleString()}
                  sub={`unique recipients ${data.uniqueRecipients.toLocaleString()}`}
                />
                <Metric
                  label="Replies"
                  value={data.replied.toLocaleString()}
                  sub="inbound this range"
                />
              </div>

              <p className="text-[10px] font-mono text-charcoal-soft pt-1">
                {calibrating
                  ? `Tone calibrating below ${BENCHMARKS_TONE_MIN_SAMPLES} sends — values shown but not scored against targets yet. `
                  : ''}
                Conversion = unique recipients who fired a conversion-flagged key-action within 7
                days of delivery.
              </p>
            </>
          );
        })()}
    </section>
  );
}
