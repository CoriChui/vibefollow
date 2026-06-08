/**
 * Shared import progress + done screens.
 *
 * Extracted from `routes/projects/import.tsx` so both the CSV wizard and the
 * Stripe backfill flow render the SAME polling progress UI and final summary
 * — no parallel copies. Both consume the `CsvImportJob` shape (the Stripe
 * backfill job maps onto the same `ImportJob` row, polled via `getImport`).
 *
 * Per `apps/web/CLAUDE.md`: no React Query — polling is a 2s `setInterval`
 * cleared in the effect cleanup.
 */

import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Spinner } from '@/components/ui/spinner';
import { errorCsvUrl, getImport, type CsvImportJob } from '@/lib/imports-client';

const POLL_INTERVAL_MS = 2_000;

// ─── Counter ──────────────────────────────────────────────────────────────────

export function Counter({
  label,
  value,
  tone,
  muted,
}: {
  label: string;
  value: number;
  tone?: 'rust';
  muted?: boolean;
}) {
  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
        {label}
      </p>
      <p
        className={
          'font-serif font-bold text-[24px] mt-1 ' +
          (tone === 'rust' ? 'text-rust' : muted ? 'text-charcoal-soft' : 'text-charcoal')
        }
      >
        {value.toLocaleString()}
      </p>
    </div>
  );
}

// ─── Progress screen ──────────────────────────────────────────────────────────

export function ProgressScreen({
  projectId,
  jobId,
  onUpdate,
  onCancel,
  /** Noun for the records being processed ("rows" for CSV, "records" for Stripe). */
  unitLabel = 'rows',
}: {
  projectId: string;
  jobId: string;
  onUpdate: (job: CsvImportJob) => void;
  onCancel: () => void;
  unitLabel?: string;
}) {
  const [latest, setLatest] = useState<CsvImportJob | null>(null);

  useEffect(() => {
    let cancelled = false;
    const tick = (): void => {
      void getImport(projectId, jobId)
        .then((j) => {
          if (cancelled) return;
          setLatest(j);
          onUpdate(j);
        })
        .catch(() => undefined);
    };
    tick();
    const id = setInterval(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [projectId, jobId]);

  if (!latest) {
    return (
      <Card variant="paper" className="p-8 text-center">
        <Spinner />
        <p className="text-sm text-charcoal-soft mt-3">Starting…</p>
      </Card>
    );
  }

  const pct =
    latest.rowsTotal > 0
      ? Math.min(
          100,
          Math.round(
            ((latest.rowsCreated + latest.rowsUpdated + latest.rowsErrored) / latest.rowsTotal) *
              100,
          ),
        )
      : 0;

  return (
    <Card variant="paper" className="p-8">
      <Eyebrow tone="teal" prefix="rule">
        {latest.status}
      </Eyebrow>
      <h2 className="font-serif font-bold text-[24px] text-charcoal mt-2">Importing</h2>
      <p className="text-sm text-charcoal-soft mt-1">
        Processing {latest.rowsTotal.toLocaleString()} {unitLabel}
      </p>

      <div className="mt-6 h-2 bg-cream-warm rounded-full overflow-hidden">
        <div
          className="h-full bg-teal-deep transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-[11px] font-mono uppercase tracking-[0.15em] text-charcoal-soft mt-2">
        {pct}%
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6">
        <Counter label="Created" value={latest.rowsCreated} />
        <Counter label="Updated" value={latest.rowsUpdated} />
        <Counter label="Errored" value={latest.rowsErrored} tone="rust" />
        <Counter label="Total" value={latest.rowsTotal} muted />
      </div>

      <div className="flex justify-end mt-6">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

// ─── Done screen ──────────────────────────────────────────────────────────────

export function DoneScreen({
  projectId,
  job,
  onReset,
  /** "Download error CSV" link only renders when this is true AND rowsErrored > 0.
   *  The Stripe backfill processor records error COUNTS but not per-row
   *  `ImportRowError` entries, so the error-CSV endpoint would download an
   *  empty file — the Stripe path passes `showErrorCsv={false}`. */
  showErrorCsv = true,
  /** Label for the primary CTA ("Import another" for CSV, "Import again" for Stripe). */
  resetLabel = 'Import another',
}: {
  projectId: string;
  job: CsvImportJob;
  onReset: () => void;
  showErrorCsv?: boolean;
  resetLabel?: string;
}) {
  const isComplete = job.status === 'completed';
  const isFailed = job.status === 'failed';
  const isCancelled = job.status === 'cancelled';
  const finishedAt = job.finishedAt
    ? DateTime.fromISO(job.finishedAt).toLocaleString(DateTime.DATETIME_MED)
    : null;

  return (
    <Card variant="paper" className="p-8">
      <div className="flex items-start gap-4">
        {isComplete ? (
          <CheckCircle2 className="w-7 h-7 text-teal-deep flex-none" strokeWidth={1.5} />
        ) : (
          <AlertTriangle className="w-7 h-7 text-rust flex-none" strokeWidth={1.5} />
        )}
        <div className="flex-1">
          <Eyebrow tone={isComplete ? 'teal' : 'rust'} prefix="rule">
            {job.status}
          </Eyebrow>
          <h2 className="font-serif font-bold text-[24px] text-charcoal mt-2">
            {isComplete && 'Import complete'}
            {isFailed && 'Import failed'}
            {isCancelled && 'Import cancelled'}
          </h2>
          {finishedAt && <p className="text-[13px] text-charcoal-soft mt-1">{finishedAt}</p>}
          {job.errorMessage && (
            <p className="text-[13px] text-rust mt-2 font-mono">{job.errorMessage}</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6">
        <Counter label="Created" value={job.rowsCreated} />
        <Counter label="Updated" value={job.rowsUpdated} />
        <Counter label="Errored" value={job.rowsErrored} tone="rust" />
        <Counter label="Total" value={job.rowsTotal} muted />
      </div>

      <div className="flex justify-end gap-3 mt-6">
        {showErrorCsv && job.rowsErrored > 0 && (
          <a
            href={errorCsvUrl(projectId, job.id)}
            className="inline-flex items-center font-mono text-[11px] uppercase tracking-[0.18em] text-teal-deep hover:text-teal-deep/80 no-underline px-3 py-1.5"
            // Server response sets Content-Disposition: attachment, so the
            // browser saves rather than navigating away.
          >
            Download error CSV →
          </a>
        )}
        <Button type="button" onClick={onReset}>
          {resetLabel}
        </Button>
      </div>
    </Card>
  );
}
