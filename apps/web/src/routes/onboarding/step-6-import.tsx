/**
 * Step 6 — optional CSV import.
 *
 * The first 5 wizard steps configure the *engine*; this final step
 * gives the founder the option to seed it with their existing users
 * before landing on the dashboard. It is intentionally optional — a
 * "Skip for now" button is always visible — because:
 *
 *   - Most founders won't have a CSV ready in the moment
 *   - The same import wizard is available later from the Users page
 *
 * The wizard step renders into the existing WizardShell's outer Card,
 * so this component uses the wizard's typographic chrome (Eyebrow,
 * font-serif headline, StepDots) and avoids nested Card chrome.
 *
 * State machine: upload → mapping → progress → done. On any terminal
 * state (cancelled, failed, completed) or on Skip, we navigate to
 * `/projects/dashboard` — Step 5 already persisted the founder's
 * selections, so onboarding is effectively complete the moment we
 * reach this step.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { DateTime } from 'luxon';
import { Upload as UploadIcon, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useWizardState } from '@/lib/use-wizard-state';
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
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const POLL_INTERVAL_MS = 2_000;
const UNMAPPED_VALUE = '__unmapped__';

type Screen = 'upload' | 'mapping' | 'progress' | 'done';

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

export function Step6Import() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [screen, setScreen] = useState<Screen>('upload');
  const [job, setJob] = useState<CsvImportJob | null>(null);
  const [preview, setPreview] = useState<CsvImportPreview | null>(null);
  const [mapping, setMapping] = useState<CsvColumnMapping | null>(null);
  const [fireWelcomeEmails, setFireWelcomeEmails] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const headline = useMemo(() => {
    if (screen === 'upload') return 'Bring your users';
    if (screen === 'mapping') return 'Review the mapping';
    if (screen === 'progress') return 'Importing';
    return 'Import complete';
  }, [screen]);

  const handleSkip = useCallback(async () => {
    if (job && (job.status === 'queued' || job.status === 'importing')) {
      // Cancel an in-flight import on Skip so the worker bails cleanly.
      await cancelImport(projectId, job.id).catch(() => undefined);
    }
    setStep(6);
    await navigate('/projects/dashboard');
  }, [job, projectId, setStep, navigate]);

  const handleFinish = useCallback(async () => {
    setStep(6);
    await navigate('/projects/dashboard');
  }, [setStep, navigate]);

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/review" label="Review" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 06 / 06 — Bring your users
      </Eyebrow>
      <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        {screen === 'upload' && (
          <>
            Bring your <em className="font-fraunces-display-soft italic text-orange">users</em> in?
          </>
        )}
        {screen !== 'upload' && headline}
      </h2>
      <p className="text-charcoal-soft text-base mb-8 max-w-[540px]">
        {screen === 'upload' &&
          'Drop a CSV from your existing tool or database export and the AI will guess the column mapping. Optional — you can do this any time from the Users page.'}
        {screen === 'mapping' &&
          "We've guessed the mapping. Adjust any field below, then start the import."}
        {screen === 'progress' && "We're processing your file — this is usually quick."}
        {screen === 'done' &&
          job?.status === 'completed' &&
          'Your users are in. Continue to the dashboard to start engaging them.'}
        {screen === 'done' && job?.status === 'failed' && (job.errorMessage ?? 'Import failed.')}
        {screen === 'done' && job?.status === 'cancelled' && 'Import cancelled.'}
      </p>

      {error && (
        <div
          className="rounded-card border-[1.5px] border-rust/40 bg-rust/5 px-4 py-3 mb-6"
          role="alert"
        >
          <p className="text-sm text-rust">{error}</p>
        </div>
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
          preview={preview}
          onPreviewLoaded={setPreview}
          onMappingChange={setMapping}
          onFireWelcomeToggle={setFireWelcomeEmails}
          onConfirmed={(updated) => {
            setJob(updated);
            setScreen('progress');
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
        />
      )}

      {screen === 'done' && job && (
        <DoneScreen projectId={projectId} job={job} onContinue={() => void handleFinish()} />
      )}

      {/* Wizard footer — Skip is always available; finish only after a
          successful upload pipeline completes. */}
      <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
        <StepDots current={6} total={6} />
        <div className="ml-auto flex gap-3 items-center">
          {screen !== 'done' && (
            <button
              type="button"
              onClick={() => void handleSkip()}
              className="text-sm text-charcoal-soft hover:text-charcoal underline underline-offset-2"
              aria-label="Skip import and go to dashboard"
            >
              Skip for now
            </button>
          )}
          {screen === 'done' && (
            <Button
              type="button"
              variant="orange"
              size="touch"
              onClick={() => void handleFinish()}
              aria-label="Go to dashboard"
            >
              Continue to dashboard →
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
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
    <div
      className={
        'border-2 border-dashed rounded-card p-10 text-center transition-colors ' +
        (isDragging ? 'border-orange bg-orange/5' : 'border-line-strong bg-cream-deep/30')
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
  );
}

// ─── Screen 2: Mapping ────────────────────────────────────────────

function MappingScreen({
  projectId,
  job,
  mapping,
  fireWelcomeEmails,
  preview,
  onPreviewLoaded,
  onMappingChange,
  onFireWelcomeToggle,
  onConfirmed,
  onError,
}: {
  projectId: string;
  job: CsvImportJob;
  mapping: CsvColumnMapping | null;
  fireWelcomeEmails: boolean;
  preview: CsvImportPreview | null;
  onPreviewLoaded: (p: CsvImportPreview) => void;
  onMappingChange: (m: CsvColumnMapping) => void;
  onFireWelcomeToggle: (v: boolean) => void;
  onConfirmed: (job: CsvImportJob) => void;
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
  }, [projectId, job.id, mapping, onMappingChange, onPreviewLoaded, onError]);

  const headers = preview?.headers ?? job.detectedHeaders;
  const effectiveMapping = mapping;

  const setField = useCallback(
    (field: keyof Omit<CsvColumnMapping, 'traits'>, header: string | null) => {
      if (!effectiveMapping) return;
      const next: CsvColumnMapping = { ...effectiveMapping, [field]: header };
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

  const canConfirm =
    !!effectiveMapping && (!!effectiveMapping.email || !!effectiveMapping.external_user_id);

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
    <div className="space-y-8">
      <p className="text-[13px] text-charcoal-soft">
        <strong className="font-semibold text-charcoal">{job.filename}</strong>
        {' · '}
        {formatBytes(job.sizeBytes)}
      </p>

      <section>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Column mapping
        </Eyebrow>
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
              Stored as JSON traits
            </p>
            <div className="flex flex-wrap gap-1.5">
              {effectiveMapping.traits.map((h) => (
                <span
                  key={h}
                  className="inline-flex items-center px-2 py-0.5 rounded bg-cream-deep text-[12px] text-charcoal-soft"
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
            historical import won&apos;t blast everyone at once.
          </span>
        </label>
      </section>

      {preview && (
        <section className="overflow-x-auto">
          <Eyebrow tone="rust" prefix="arrow" className="mb-3">
            Preview
          </Eyebrow>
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
                <tr key={i} className="border-t border-line">
                  {preview.headers.map((h) => (
                    <td key={h} className="py-1.5 pr-3 text-charcoal align-top">
                      {row[h] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="flex justify-end">
        <Button
          type="button"
          variant="orange"
          size="touch"
          disabled={!canConfirm || confirming}
          onClick={() => void handleConfirm()}
        >
          {confirming ? 'Starting…' : 'Start import →'}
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
}: {
  projectId: string;
  jobId: string;
  onUpdate: (job: CsvImportJob) => void;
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
  }, [projectId, jobId, onUpdate]);

  if (!latest) {
    return (
      <div className="text-center py-10">
        <Spinner />
        <p className="text-sm text-charcoal-soft mt-3">Starting…</p>
      </div>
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
    <div>
      <p className="text-sm text-charcoal-soft mb-4">
        Processing {latest.rowsTotal.toLocaleString()} rows
      </p>
      <div className="h-2 bg-cream-deep rounded-full overflow-hidden">
        <div
          className="h-full bg-orange transition-all duration-300"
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
    </div>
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
  onContinue,
}: {
  projectId: string;
  job: CsvImportJob;
  onContinue: () => void;
}) {
  const isComplete = job.status === 'completed';
  const finishedAt = job.finishedAt
    ? DateTime.fromISO(job.finishedAt).toLocaleString(DateTime.DATETIME_MED)
    : null;

  return (
    <div>
      <div className="flex items-start gap-3 mb-6">
        {isComplete ? (
          <CheckCircle2 className="w-6 h-6 text-teal-deep flex-none" strokeWidth={1.5} />
        ) : (
          <AlertTriangle className="w-6 h-6 text-rust flex-none" strokeWidth={1.5} />
        )}
        <div>
          {finishedAt && <p className="text-[13px] text-charcoal-soft">{finishedAt}</p>}
          {job.errorMessage && (
            <p className="text-[13px] text-rust mt-1 font-mono">{job.errorMessage}</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Counter label="Created" value={job.rowsCreated} />
        <Counter label="Updated" value={job.rowsUpdated} />
        <Counter label="Errored" value={job.rowsErrored} tone="rust" />
        <Counter label="Total" value={job.rowsTotal} muted />
      </div>

      {job.rowsErrored > 0 && (
        <div className="mt-6">
          <a
            href={errorCsvUrl(projectId, job.id)}
            className="inline-flex items-center font-mono text-[11px] uppercase tracking-[0.18em] text-teal-deep hover:text-teal-deep/80 no-underline"
          >
            Download error CSV →
          </a>
        </div>
      )}
      {/* The "Continue to dashboard" button is rendered in the wizard
          footer so the chrome stays consistent across screens. We expose
          `onContinue` for parity even though the footer drives the click. */}
      <span hidden aria-hidden="true" onClick={onContinue} />
    </div>
  );
}
