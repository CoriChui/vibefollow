/**
 * Import — user import surface at `/projects/import`.
 *
 * Hosts two import modes as tabs:
 *   • csv    — CSV upload wizard (four internal screens: upload, mapping,
 *              progress, done).
 *   • stripe — Stripe restricted-key connector + backfill job.
 *
 * CSV internal state machine:
 *   1. upload         — dropzone + file picker. 50MB cap.
 *   2. mapping        — review the AI-suggested column mapping; override
 *                       any field via the per-column <Select>. Preview
 *                       shows the first 10 rows live as the founder edits.
 *   3. progress       — polls the job every 2s; renders the counters
 *                       and a cancel button.
 *   4. done           — final counts + "Download error CSV" if any rows
 *                       errored, plus a "Back to dashboard" CTA.
 *
 * Per `apps/web/CLAUDE.md`: no React Query, no native <select>, no
 * `new Date(string)`. Polling cadence is 2s via setInterval cleared in
 * the effect cleanup.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { Upload as UploadIcon, X, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Eyebrow } from '@/components/ui/eyebrow';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, type TabDef } from '@/components/ui/tabs';
import { StripeImportTab } from '@/components/import/stripe-import-tab';
import {
  cancelImport,
  confirmImport,
  errorCsvUrl,
  getImport,
  getImportPreview,
  uploadCsv,
  type CsvColumnMapping,
  type CsvImportJob,
  type CsvImportPreview,
} from '@/lib/imports-client';

// ─── Tab definitions (stable references, defined at module scope) ─────────────

const IMPORT_TABS: TabDef[] = [
  { value: 'csv', label: 'CSV' },
  { value: 'stripe', label: 'Stripe' },
];

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const POLL_INTERVAL_MS = 2_000;

type WizardScreen = 'upload' | 'mapping' | 'progress' | 'done';

const CANONICAL_FIELDS: Array<{ key: keyof Omit<CsvColumnMapping, 'traits'>; label: string }> = [
  { key: 'email', label: 'Email' },
  { key: 'external_user_id', label: 'User ID' },
  { key: 'signup_at', label: 'Signup date' },
  { key: 'timezone', label: 'Timezone' },
  { key: 'first_name', label: 'First name' },
  { key: 'last_name', label: 'Last name' },
];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function Import() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [screen, setScreen] = useState<WizardScreen>('upload');
  const [job, setJob] = useState<CsvImportJob | null>(null);
  const [preview, setPreview] = useState<CsvImportPreview | null>(null);
  const [mapping, setMapping] = useState<CsvColumnMapping | null>(null);
  const [fireWelcomeEmails, setFireWelcomeEmails] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!projectId) {
    return (
      <div className="py-10 px-6">
        <p className="text-sm text-rust" role="alert">
          No active project selected. Go to Projects and pick one.
        </p>
      </div>
    );
  }

  return (
    <div className="py-6 px-4 md:py-10 md:px-8 lg:px-10 max-w-4xl mx-auto">
      <header className="mb-6">
        <Eyebrow tone="teal" prefix="rule">
          Import
        </Eyebrow>
        <h1 className="font-serif font-bold text-[28px] md:text-[36px] leading-tight tracking-[-0.02em] text-charcoal mt-2">
          Import users
        </h1>
        <p className="text-sm text-charcoal-soft mt-2 max-w-[640px]">
          Bring your existing customers in via CSV or connect your Stripe account for a one-click
          backfill of signups, trials, conversions, and payment history.
        </p>
      </header>

      <Tabs tabs={IMPORT_TABS} defaultValue="csv" hashSync>
        {(activeTab) => (
          <>
            {activeTab === 'csv' && (
              <div>
                {error && (
                  <Card
                    variant="paper"
                    className="border-l-[4px] border-l-rust p-4 mb-6"
                    role="alert"
                  >
                    <p className="text-sm text-charcoal">{error}</p>
                  </Card>
                )}

                {screen === 'upload' && (
                  <UploadScreen
                    projectId={projectId}
                    onUploaded={(j) => {
                      setJob(j);
                      setMapping(j.aiMapping);
                      setScreen('mapping');
                    }}
                    onError={setError}
                  />
                )}

                {screen === 'mapping' && job && (
                  <MappingScreen
                    projectId={projectId}
                    job={job}
                    mapping={mapping}
                    fireWelcomeEmails={fireWelcomeEmails}
                    onMappingChange={setMapping}
                    onFireWelcomeToggle={setFireWelcomeEmails}
                    onPreviewLoaded={setPreview}
                    preview={preview}
                    onConfirmed={(updated) => {
                      setJob(updated);
                      setScreen('progress');
                    }}
                    onCancel={async () => {
                      await cancelImport(projectId, job.id).catch(() => undefined);
                      resetWizard();
                    }}
                    onError={setError}
                  />
                )}

                {screen === 'progress' && job && (
                  <ProgressScreen
                    projectId={projectId}
                    jobId={job.id}
                    onUpdate={(updated) => {
                      setJob(updated);
                      if (
                        updated.status === 'completed' ||
                        updated.status === 'failed' ||
                        updated.status === 'cancelled'
                      ) {
                        setScreen('done');
                      }
                    }}
                    onCancel={async () => {
                      await cancelImport(projectId, job.id).catch(() => undefined);
                    }}
                  />
                )}

                {screen === 'done' && job && (
                  <DoneScreen projectId={projectId} job={job} onReset={resetWizard} />
                )}
              </div>
            )}

            {activeTab === 'stripe' && <StripeImportTab projectId={projectId} />}
          </>
        )}
      </Tabs>
    </div>
  );

  function resetWizard(): void {
    setScreen('upload');
    setJob(null);
    setMapping(null);
    setPreview(null);
    setFireWelcomeEmails(false);
    setError(null);
  }
}

// ─── Screen 1: Upload ─────────────────────────────────────────────

function UploadScreen({
  projectId,
  onUploaded,
  onError,
}: {
  projectId: string;
  onUploaded: (job: CsvImportJob) => void;
  onError: (message: string | null) => void;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFile = useCallback(
    async (file: File) => {
      onError(null);
      if (!file.name.toLowerCase().endsWith('.csv')) {
        onError('Please upload a .csv file.');
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        onError(`File exceeds the ${Math.round(MAX_FILE_BYTES / (1024 * 1024))}MB limit.`);
        return;
      }
      setUploading(true);
      try {
        const job = await uploadCsv(projectId, file);
        onUploaded(job);
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Upload failed.');
      } finally {
        setUploading(false);
      }
    },
    [projectId, onUploaded, onError],
  );

  return (
    <Card variant="paper" className="p-8">
      <div
        className={
          'border-2 border-dashed rounded-lg p-10 text-center transition-colors ' +
          (isDragging ? 'border-teal-deep bg-teal-deep/5' : 'border-charcoal-soft/30 bg-cream')
        }
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void handleFile(file);
        }}
      >
        <UploadIcon className="w-8 h-8 text-charcoal-soft mx-auto mb-3" strokeWidth={1.5} />
        <p className="font-serif text-[18px] text-charcoal mb-2">Drop a CSV here</p>
        <p className="text-[13px] text-charcoal-soft mb-4">
          Headers in row 1. Up to {Math.round(MAX_FILE_BYTES / (1024 * 1024))}MB.
        </p>
        {/* TODO(ui-primitive): file */}
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? 'Uploading…' : 'Choose file'}
        </Button>
      </div>
    </Card>
  );
}

// ─── Screen 2: Mapping ────────────────────────────────────────────

const UNMAPPED_VALUE = '__unmapped__';

function MappingScreen({
  projectId,
  job,
  mapping,
  fireWelcomeEmails,
  onMappingChange,
  onFireWelcomeToggle,
  onPreviewLoaded,
  preview,
  onConfirmed,
  onCancel,
  onError,
}: {
  projectId: string;
  job: CsvImportJob;
  mapping: CsvColumnMapping | null;
  fireWelcomeEmails: boolean;
  onMappingChange: (m: CsvColumnMapping) => void;
  onFireWelcomeToggle: (v: boolean) => void;
  preview: CsvImportPreview | null;
  onPreviewLoaded: (p: CsvImportPreview) => void;
  onConfirmed: (job: CsvImportJob) => void;
  onCancel: () => void;
  onError: (message: string | null) => void;
}) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getImportPreview(projectId, job.id)
      .then((p) => {
        if (cancelled) return;
        onPreviewLoaded(p);
        if (!mapping) {
          // Mapper failed earlier — start with everything in traits.
          const blank: CsvColumnMapping = {
            email: null,
            external_user_id: null,
            signup_at: null,
            timezone: null,
            first_name: null,
            last_name: null,
            traits: p.headers,
          };
          onMappingChange(blank);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) onError(err instanceof Error ? err.message : 'Preview failed.');
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, job.id]);

  const headers = preview?.headers ?? job.detectedHeaders;
  const effectiveMapping = mapping;

  const setField = useCallback(
    (field: keyof Omit<CsvColumnMapping, 'traits'>, header: string | null) => {
      if (!effectiveMapping) return;
      const next: CsvColumnMapping = { ...effectiveMapping, [field]: header };
      // Move any header reassigned away from another canonical field into traits;
      // pull a newly-claimed header out of traits.
      const used = new Set(
        CANONICAL_FIELDS.map((f) =>
          f.key === field ? header : (next[f.key] as string | null),
        ).filter((v): v is string => v !== null),
      );
      next.traits = headers.filter((h) => !used.has(h));
      onMappingChange(next);
    },
    [effectiveMapping, headers, onMappingChange],
  );

  const canConfirm = useMemo(
    () => !!effectiveMapping && (!!effectiveMapping.email || !!effectiveMapping.external_user_id),
    [effectiveMapping],
  );

  const handleConfirm = useCallback(async () => {
    if (!effectiveMapping) return;
    setConfirming(true);
    onError(null);
    try {
      const updated = await confirmImport(projectId, job.id, {
        columnMapping: effectiveMapping,
        fireWelcomeEmails,
      });
      onConfirmed(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Confirm failed.');
    } finally {
      setConfirming(false);
    }
  }, [projectId, job.id, effectiveMapping, fireWelcomeEmails, onConfirmed, onError]);

  return (
    <div className="space-y-6">
      <Card variant="paper" className="p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
              File
            </p>
            <p className="text-[15px] text-charcoal mt-1">
              <strong className="font-semibold">{job.filename}</strong>
              <span className="text-charcoal-soft"> · {formatBytes(job.sizeBytes)}</span>
            </p>
          </div>
          <Button type="button" variant="ghost" onClick={onCancel}>
            <X className="w-4 h-4 mr-1.5" strokeWidth={1.75} />
            Cancel
          </Button>
        </div>
        {job.aiMapping && (
          <p className="text-[13px] text-charcoal-soft mt-2">
            We&rsquo;ve suggested a mapping using AI. Review and adjust any field below.
          </p>
        )}
      </Card>

      <Card variant="paper" className="p-6">
        <h2 className="font-serif font-bold text-[20px] text-charcoal mb-4">Column mapping</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {CANONICAL_FIELDS.map(({ key, label }) => (
            <div key={key} className="flex flex-col gap-1.5">
              <label className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
                {label}
              </label>
              <Select
                value={effectiveMapping?.[key] ?? UNMAPPED_VALUE}
                onValueChange={(v) => setField(key, v === UNMAPPED_VALUE ? null : v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="(unmapped)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNMAPPED_VALUE}>(unmapped)</SelectItem>
                  {headers.map((h) => (
                    <SelectItem key={h} value={h}>
                      {h}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>

        {effectiveMapping && effectiveMapping.traits.length > 0 && (
          <div className="mt-6">
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft mb-2">
              Traits (other columns)
            </p>
            <p className="text-[13px] text-charcoal-soft mb-2">
              These columns will be stored as JSON properties on each user.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {effectiveMapping.traits.map((h) => (
                <span
                  key={h}
                  className="inline-flex items-center px-2 py-0.5 rounded bg-cream-warm text-[12px] text-charcoal-soft"
                >
                  {h}
                </span>
              ))}
            </div>
          </div>
        )}

        <label className="flex items-start gap-3 mt-6 cursor-pointer">
          {/* TODO(ui-primitive): checkbox */}
          <input
            type="checkbox"
            checked={fireWelcomeEmails}
            onChange={(e) => onFireWelcomeToggle(e.target.checked)}
            className="mt-1"
          />
          <span className="text-[13px] text-charcoal-soft">
            <strong className="font-semibold text-charcoal">Treat as fresh signups.</strong> Fire
            welcome emails for any row signed up within the welcome window. Off by default — a large
            historical import should NOT email everyone at once.
          </span>
        </label>
      </Card>

      {preview && (
        <Card variant="paper" className="p-6 overflow-x-auto">
          <h2 className="font-serif font-bold text-[18px] text-charcoal mb-3">Preview</h2>
          <table className="w-full text-[12px]">
            <thead>
              <tr>
                {preview.headers.map((h) => (
                  <th
                    key={h}
                    className="text-left font-mono uppercase tracking-[0.15em] text-charcoal-soft text-[10px] pb-2 pr-3"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row, i) => (
                <tr key={i} className="border-t border-charcoal-soft/10">
                  {preview.headers.map((h) => (
                    <td key={h} className="py-1.5 pr-3 text-charcoal align-top">
                      {row[h] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <div className="flex items-center justify-end gap-3">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!canConfirm || confirming}
          onClick={() => void handleConfirm()}
        >
          {confirming ? 'Starting…' : 'Start import'}
        </Button>
      </div>
    </div>
  );
}

// ─── Screen 3: Progress ───────────────────────────────────────────

function ProgressScreen({
  projectId,
  jobId,
  onUpdate,
  onCancel,
}: {
  projectId: string;
  jobId: string;
  onUpdate: (job: CsvImportJob) => void;
  onCancel: () => void;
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
        Processing {latest.rowsTotal.toLocaleString()} rows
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

function Counter({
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

// ─── Screen 4: Done ───────────────────────────────────────────────

function DoneScreen({
  projectId,
  job,
  onReset,
}: {
  projectId: string;
  job: CsvImportJob;
  onReset: () => void;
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
        {job.rowsErrored > 0 && (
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
          Import another
        </Button>
      </div>
    </Card>
  );
}
