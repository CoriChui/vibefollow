/**
 * /admin/cogs — per-founder Cost-of-Goods-Sold dashboard.
 *
 * Admin-only (gated server-side by ADMIN_EMAILS). Shows MRR, LLM cost,
 * and gross margin per founder for the current calendar month, plus a
 * portfolio total. Cost rolls up Draft + CohortDraft + ChatSession.
 */

import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { getCogs, type CogsRow, type CogsSummary } from '../../lib/api';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Pill, type BadgeProps } from '@/components/ui/badge';
import { SectionHead } from '@/components/ui/section-head';
import { Skeleton } from '@/components/ui/skeleton';

function planVariant(plan: CogsRow['plan']): BadgeProps['variant'] {
  if (plan === 'trial') return 'pending';
  if (plan === 'enterprise') return 'sent';
  return 'approved';
}

function marginVariant(percent: number | null): BadgeProps['variant'] {
  if (percent === null) return 'skipped';
  if (percent < 0) return 'pending'; // losing money
  if (percent < 50) return 'pending';
  return 'approved';
}

function fmtUsd(n: number | null): string {
  if (n === null) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-$' : '$';
  return abs >= 100 ? `${sign}${abs.toFixed(0)}` : `${sign}${abs.toFixed(2)}`;
}

function CogsSkeleton() {
  // Skeleton-parity rule (founder feedback 2026-05-26): only mask
  // backend-loaded values. The stat eyebrows (MRR, LLM cost, Gross
  // margin, Margin %) and the per-founder table column headers all
  // render as real text during loading.
  const STAT_LABELS: Array<{ label: string; tone: 'rust' | 'teal' }> = [
    { label: 'MRR', tone: 'teal' },
    { label: 'LLM cost', tone: 'rust' },
    { label: 'Gross margin', tone: 'teal' },
    { label: 'Margin %', tone: 'teal' },
  ];
  return (
    <div className="space-y-6" aria-busy="true">
      <Card variant="paper" className="p-6 md:p-8">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-10">
          {STAT_LABELS.map(({ label, tone }) => (
            <div key={label} className="space-y-2">
              <Eyebrow tone={tone} prefix="none">
                {label}
              </Eyebrow>
              <Skeleton className="h-8 w-24" />
            </div>
          ))}
        </div>
      </Card>
      <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden bg-paper">
        <div className="hidden md:grid grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr] gap-6 px-5 py-3 bg-cream-warm border-b-[1.5px] border-charcoal font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
          <span>Founder</span>
          <span className="text-right">MRR</span>
          <span className="text-right">Cost</span>
          <span className="text-right">Margin $</span>
          <span className="text-right">Margin %</span>
          <span className="text-right">Users</span>
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr] gap-2 md:gap-6 px-5 py-4 border-b-[1.5px] border-line last:border-b-0 items-center"
          >
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-16 md:ml-auto" />
            <Skeleton className="h-4 w-16 md:ml-auto" />
            <Skeleton className="h-4 w-16 md:ml-auto" />
            <Skeleton className="h-[22px] w-16 rounded-pill md:ml-auto" />
            <Skeleton className="h-4 w-12 md:ml-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function Cogs() {
  const [summary, setSummary] = useState<CogsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [yearMonth, setYearMonth] = useState<string>(DateTime.utc().toFormat('yyyy-MM'));

  useEffect(() => {
    let cancelled = false;
    setSummary(null);
    setError(null);
    void getCogs(yearMonth)
      .then((data) => {
        if (!cancelled) setSummary(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      });
    return () => {
      cancelled = true;
    };
  }, [yearMonth]);

  function monthOptions(): string[] {
    const now = DateTime.utc().startOf('month');
    return Array.from({ length: 6 }).map((_, i) => now.minus({ months: i }).toFormat('yyyy-MM'));
  }

  return (
    <div className="py-6 px-4 md:py-8 md:px-8 lg:px-12 space-y-6">
      <SectionHead
        eyebrow="Admin"
        heading={
          <>
            <em>COGS</em> by founder
          </>
        }
        sub="Per-founder LLM spend (drafts, cohort drafts, chat) against monthly MRR. Sorted by descending cost."
        className="mb-2"
      />

      {/* Month picker */}
      <div className="flex items-center gap-3">
        <label
          htmlFor="cogs-month"
          className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft"
        >
          Month
        </label>
        <select
          id="cogs-month"
          value={yearMonth}
          onChange={(e) => setYearMonth(e.target.value)}
          className="border-[1.5px] border-charcoal rounded-pill bg-paper px-3 py-1.5 text-sm font-medium"
        >
          {monthOptions().map((m) => (
            <option key={m} value={m}>
              {DateTime.fromFormat(m, 'yyyy-MM').toFormat('LLLL yyyy')}
            </option>
          ))}
        </select>
      </div>

      {error !== null && (
        <Card variant="paper" className="p-4 md:p-5 border-rust">
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        </Card>
      )}

      {summary === null && error === null && <CogsSkeleton />}

      {summary !== null && (
        <>
          {/* Totals */}
          <Card variant="paper" className="p-6 md:p-8">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-10">
              <Stat eyebrow="MRR" value={fmtUsd(summary.totals.mrrUsd)} tone="teal" />
              <Stat eyebrow="LLM cost" value={fmtUsd(summary.totals.costUsd)} tone="rust" />
              <Stat
                eyebrow="Gross margin"
                value={fmtUsd(summary.totals.grossMarginUsd)}
                tone={summary.totals.grossMarginUsd >= 0 ? 'teal' : 'rust'}
              />
              <Stat
                eyebrow="Margin %"
                value={
                  summary.totals.grossMarginPercent === null
                    ? '—'
                    : `${summary.totals.grossMarginPercent}%`
                }
                tone={
                  summary.totals.grossMarginPercent === null ||
                  summary.totals.grossMarginPercent >= 50
                    ? 'teal'
                    : 'rust'
                }
              />
            </div>
          </Card>

          {/* Per-founder table */}
          {summary.rows.length === 0 ? (
            <Card variant="paper" className="p-12 text-center">
              <p className="text-sm text-charcoal-soft">No founders or activity this month.</p>
            </Card>
          ) : (
            <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden bg-paper">
              <div className="hidden md:grid grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr] gap-6 px-5 py-3 bg-cream-warm border-b-[1.5px] border-charcoal font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
                <span>Founder</span>
                <span className="text-right">MRR</span>
                <span className="text-right">Cost</span>
                <span className="text-right">Margin $</span>
                <span className="text-right">Margin %</span>
                <span className="text-right">Users</span>
              </div>
              {summary.rows.map((row) => (
                <div
                  key={row.founderId}
                  className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr] gap-2 md:gap-6 px-5 py-4 border-b-[1.5px] border-line last:border-b-0 items-center"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-charcoal truncate">
                      {row.founderName ?? row.founderEmail}
                    </div>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <Pill variant={planVariant(row.plan)}>{row.plan}</Pill>
                      <span className="text-[11px] text-charcoal-soft truncate">
                        {row.founderEmail}
                      </span>
                    </div>
                  </div>
                  <div className="md:text-right text-charcoal">
                    <span className="md:hidden font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mr-2">
                      MRR
                    </span>
                    {fmtUsd(row.mrrUsd)}
                  </div>
                  <div className="md:text-right text-charcoal">
                    <span className="md:hidden font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mr-2">
                      Cost
                    </span>
                    <span
                      title={`Drafts $${row.costBreakdownUsd.drafts.toFixed(2)} · Cohort $${row.costBreakdownUsd.cohortDrafts.toFixed(2)} · Chat $${row.costBreakdownUsd.chat.toFixed(2)}`}
                    >
                      {fmtUsd(row.costUsd)}
                    </span>
                  </div>
                  <div className="md:text-right text-charcoal">
                    <span className="md:hidden font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mr-2">
                      Margin
                    </span>
                    {fmtUsd(row.grossMarginUsd)}
                  </div>
                  <div className="md:text-right">
                    {row.grossMarginPercent === null ? (
                      <span className="text-charcoal-soft">—</span>
                    ) : (
                      <Pill variant={marginVariant(row.grossMarginPercent)}>
                        {row.grossMarginPercent}%
                      </Pill>
                    )}
                  </div>
                  <div className="md:text-right text-charcoal">
                    {row.activeNurturedUsers.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ eyebrow, value, tone }: { eyebrow: string; value: string; tone: 'rust' | 'teal' }) {
  return (
    <div className="space-y-2">
      <Eyebrow tone={tone} prefix="none">
        {eyebrow}
      </Eyebrow>
      <div className="font-serif font-bold text-[28px] leading-none tracking-[-0.02em]">
        {value}
      </div>
    </div>
  );
}
