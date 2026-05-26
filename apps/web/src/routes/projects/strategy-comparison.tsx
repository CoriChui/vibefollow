// Strategy-comparison admin route — Phase 3 of the cohort-based-draft-generation plan.
// Renders side-by-side metrics for each draft_generation_strategy + the Bayesian
// stopping verdict on the active arm pair (per_user_sonnet vs cohort_with_opener).
//
// Founder-authed. Hidden until at least one strategy has ≥1 delivered send.

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  getBenchmarksByStrategy,
  DRAFT_GENERATION_STRATEGIES,
  type Benchmarks,
  type BenchmarksByStrategy,
  type DraftGenerationStrategy,
} from '@/lib/benchmarks-client';
import { computeBayesianStop, type BayesianStopResult } from '@/lib/bayesian-stop';
import { Card } from '@/components/ui/card';
import { SectionHead } from '@/components/ui/section-head';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Pill } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const STRATEGY_LABELS: Record<DraftGenerationStrategy, string> = {
  per_user_sonnet: 'Per-user · Sonnet',
  per_user_haiku: 'Per-user · Haiku',
  cohort_only: 'Cohort · body only',
  cohort_with_opener: 'Cohort · body + Haiku opener',
};

const STRATEGY_DESCRIPTIONS: Record<DraftGenerationStrategy, string> = {
  per_user_sonnet: 'Baseline. One Sonnet call per recipient. Highest quality, highest cost.',
  per_user_haiku:
    'One Haiku call per recipient. ~3× cheaper than Sonnet with no architectural change.',
  cohort_only: 'Cluster users; one Sonnet call per cohort; merge-tag substitution per recipient.',
  cohort_with_opener:
    'Cohort body + per-user Haiku opener. Best cost/quality tradeoff per the engagement research.',
};

/** Plan §Phase 3: act once ≥800 delivered sends per arm. */
const MIN_SAMPLES_FOR_DECISION = 800;

function formatRate(rate: number | null): string {
  if (rate === null) return '—';
  if (rate === 0) return '0%';
  if (rate < 0.001) return '<0.1%';
  return `${(rate * 100).toFixed(rate < 0.01 ? 2 : 1)}%`;
}

function sampleSizeBadge(b: Benchmarks): {
  label: string;
  variant: 'approved' | 'pending' | 'skipped';
} {
  const denom = b.delivered + b.opened + b.clicked;
  if (denom === 0) return { label: 'No sends', variant: 'skipped' };
  if (denom < MIN_SAMPLES_FOR_DECISION) {
    return { label: `Calibrating · ${denom}/${MIN_SAMPLES_FOR_DECISION}`, variant: 'pending' };
  }
  return { label: `${denom} delivered`, variant: 'approved' };
}

function StrategyCard({ strategy, b }: { strategy: DraftGenerationStrategy; b: Benchmarks }) {
  const denom = b.delivered + b.opened + b.clicked;
  const badge = sampleSizeBadge(b);
  return (
    <Card variant="paper" className="p-4 md:p-6 space-y-4 h-full">
      <header className="space-y-2">
        <Eyebrow tone="teal" prefix="none" className="text-[11px] md:text-[10px]">
          {STRATEGY_LABELS[strategy]}
        </Eyebrow>
        <p className="text-[13px] md:text-[12px] text-charcoal-soft leading-snug">
          {STRATEGY_DESCRIPTIONS[strategy]}
        </p>
        <div>
          <Pill variant={badge.variant}>{badge.label}</Pill>
        </div>
      </header>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[14px] md:text-[13px]">
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">CTR</dt>
        <dd className="text-right tabular-nums">{formatRate(b.clickRate)}</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          Open
        </dt>
        <dd className="text-right tabular-nums">{formatRate(b.openRate)}</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          Reply
        </dt>
        <dd className="text-right tabular-nums">{formatRate(b.replyRate)}</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          Bounce
        </dt>
        <dd className="text-right tabular-nums">{formatRate(b.bounceRate)}</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          Complaint
        </dt>
        <dd className="text-right tabular-nums">{formatRate(b.complaintRate)}</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          Conversions
        </dt>
        <dd className="text-right tabular-nums">{b.conversions}</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          Volume
        </dt>
        <dd className="text-right tabular-nums">{denom.toLocaleString()}</dd>
      </dl>
    </Card>
  );
}

function BayesianVerdict({ verdict }: { verdict: BayesianStopResult }) {
  const variant: 'approved' | 'pending' | 'skipped' =
    verdict.decision === 'equivalence_reached'
      ? 'approved'
      : verdict.decision === 'abort_regression'
        ? 'pending'
        : 'skipped';
  const label =
    verdict.decision === 'equivalence_reached'
      ? 'Equivalence reached'
      : verdict.decision === 'abort_regression'
        ? 'Regression detected — abort'
        : 'Collecting data';

  // CI display: convert absolute CTR delta to percentage points.
  const [lo, hi] = verdict.credibleInterval;
  const ciDisplay =
    Number.isFinite(lo) && Number.isFinite(hi)
      ? `[${(lo * 100).toFixed(2)}, ${(hi * 100).toFixed(2)}] pp`
      : '—';

  return (
    <Card variant="paper" className="p-4 md:p-6 space-y-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <Eyebrow tone="rust" prefix="arrow" className="text-[11px] md:text-[10px]">
          Bayesian verdict
        </Eyebrow>
        <Pill variant={variant}>{label}</Pill>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 md:gap-x-6 gap-y-2 text-[14px] md:text-[13px]">
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          Median Δ CTR
        </dt>
        <dd className="text-right tabular-nums">{(verdict.median * 100).toFixed(2)} pp</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          95% credible interval
        </dt>
        <dd className="text-right tabular-nums">{ciDisplay}</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          P(treatment better)
        </dt>
        <dd className="text-right tabular-nums">{(verdict.pTreatmentBetter * 100).toFixed(1)}%</dd>
        <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
          P(beyond guardrail)
        </dt>
        <dd className="text-right tabular-nums">{(verdict.pBeyondGuardrail * 100).toFixed(1)}%</dd>
      </dl>
      <p className="text-[11px] font-mono text-charcoal-soft">
        Compares <code>cohort_with_opener</code> (treatment) against <code>per_user_sonnet</code>{' '}
        (control). Stops on equivalence at ±10% relative band or on regression beyond 15%.
      </p>
    </Card>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded layout: SectionHead, BayesianVerdict card, and a 2-column
// grid of 4 StrategyCard placeholders (each with description + 7 metric rows).

function StrategyCardSkeleton({ strategy }: { strategy: DraftGenerationStrategy }) {
  // Static text (strategy label, description, metric row labels)
  // renders as real copy. Only the metric values + sample-size pill
  // are skeletonised.
  const metricLabels = ['CTR', 'Open', 'Reply', 'Bounce', 'Complaint', 'Conversions', 'Volume'];
  return (
    <Card variant="paper" className="p-6 space-y-4">
      <header className="space-y-2">
        <Eyebrow tone="teal" prefix="none" className="text-[11px] md:text-[10px]">
          {STRATEGY_LABELS[strategy]}
        </Eyebrow>
        <p className="text-[13px] md:text-[12px] text-charcoal-soft leading-snug">
          {STRATEGY_DESCRIPTIONS[strategy]}
        </p>
        <div>
          <Skeleton className="h-[22px] w-28 rounded-pill" />
        </div>
      </header>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        {metricLabels.map((label) => (
          <Fragment key={label}>
            <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
              {label}
            </dt>
            <dd>
              <Skeleton className="h-[14px] w-12 ml-auto" />
            </dd>
          </Fragment>
        ))}
      </dl>
    </Card>
  );
}

function StrategyComparisonSkeleton() {
  // Skeleton-parity rule (founder feedback 2026-05-26): static text
  // (eyebrow, heading, sub, section labels) renders as real copy at
  // cold-start. Only the per-card metric values are skeletonised.
  return (
    <div
      className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-8 md:space-y-10"
      aria-busy="true"
      aria-label="Loading strategy comparison"
    >
      <SectionHead
        eyebrow="A/B comparison"
        heading="Strategy comparison"
        sub="Phase-3 dogfooding view: compare engagement + cost across the four draft-generation strategies. Bayesian stopping verdict below."
      />

      {/* BayesianVerdict card */}
      <Card variant="paper" className="p-6 space-y-3">
        <div className="flex items-center gap-3">
          <Eyebrow tone="rust" prefix="arrow" className="text-[11px] md:text-[10px]">
            Bayesian verdict
          </Eyebrow>
          <Skeleton className="h-[22px] w-28 rounded-pill" />
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
          {[
            'Median Δ CTR',
            '95% credible interval',
            'P(treatment better)',
            'P(beyond guardrail)',
          ].map((label) => (
            <Fragment key={label}>
              <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
                {label}
              </dt>
              <dd>
                <Skeleton className="h-[14px] w-20 ml-auto" />
              </dd>
            </Fragment>
          ))}
        </dl>
        <p className="text-[11px] font-mono text-charcoal-soft">
          Compares <code>cohort_with_opener</code> (treatment) against <code>per_user_sonnet</code>{' '}
          (control). Stops on equivalence at ±10% relative band or on regression beyond 15%.
        </p>
      </Card>

      {/* Strategy card grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {DRAFT_GENERATION_STRATEGIES.map((s) => (
          <StrategyCardSkeleton key={s} strategy={s} />
        ))}
      </div>
    </div>
  );
}

export function StrategyComparison() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [data, setData] = useState<BenchmarksByStrategy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected.');
      return;
    }
    getBenchmarksByStrategy(projectId, '30d')
      .then((d) => setData(d))
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [projectId]);

  const verdict = useMemo(() => {
    if (!data) return null;
    const control = data.byStrategy.per_user_sonnet;
    const treatment = data.byStrategy.cohort_with_opener;
    return computeBayesianStop({
      control: { n: control.delivered + control.opened + control.clicked, k: control.clicked },
      treatment: {
        n: treatment.delivered + treatment.opened + treatment.clicked,
        k: treatment.clicked,
      },
    });
  }, [data]);

  if (loading) {
    return <StrategyComparisonSkeleton />;
  }

  if (error) {
    return (
      <div className="py-6 px-4 md:py-12 md:px-8">
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-8 md:space-y-10">
      <SectionHead
        eyebrow="A/B comparison"
        heading={
          <>
            Strategy <em>face-off</em>
          </>
        }
        sub="Phase-3 dogfooding view: compare engagement + cost across the four draft-generation strategies. Bayesian stopping verdict below."
      />

      {verdict && <BayesianVerdict verdict={verdict} />}

      {/* Strategy cards stack vertically at <md per the M3 DoD ("stacked
          A/B summary cards"). At sm+ the 2-col grid kicks in so a tablet
          founder still sees side-by-side cards. Each card is mobile-padded
          internally (p-4 md:p-6) so the dense metric grid stays readable
          at 360px. The carousel pattern is reserved for chart-like
          surfaces (Analytics MTD/sender-quality/AI-cost) — A/B summary
          cards are dense text, not charts, so stacking reads better than
          swiping through them. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {DRAFT_GENERATION_STRATEGIES.map((s) => (
          <StrategyCard key={s} strategy={s} b={data.byStrategy[s]} />
        ))}
      </div>

      <p className="text-xs text-charcoal-soft font-mono">
        Window: {new Date(data.from).toLocaleString()} → {new Date(data.to).toLocaleString()} ·
        Threshold to stop: ≥{MIN_SAMPLES_FOR_DECISION} delivered per arm.
      </p>
    </div>
  );
}
