/**
 * StripeImportTab — the Stripe tab rendered inside the /projects/import route.
 *
 * States:
 *   1. Not connected → password-masked key input + instructions + Connect button.
 *   2. Connected     → account info, optional backfill-window select, "Import my
 *                       customers" button.  On backfill start the component hands
 *                       off rendering to the shared ImportProgress / ImportDone
 *                       sub-components (the same ones used by the CSV path,
 *                       re-exported from this file for the route to use).
 *   3. During/after backfill → ProgressScreen / DoneScreen (reused from
 *                       import.tsx via extracted shared components).
 *
 * UI primitives only — no native <select> or <input> directly in feature code.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { CheckCircle2, AlertTriangle, Link as LinkIcon, Unlink } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Spinner } from '@/components/ui/spinner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useStripeConnection,
  useConnectStripe,
  useDisconnectStripe,
  useStripeBackfill,
} from '@/lib/hooks/stripe-connection';
import { getImport, type CsvImportJob } from '@/lib/imports-client';

// ─── Shared progress UI (reused from the CSV path) ────────────────────────────

const POLL_INTERVAL_MS = 2_000;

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

/** Shared progress screen — polls getImport(projectId, jobId) every 2s. */
export function ImportProgress({
  projectId,
  jobId,
  onUpdate,
  onCancel,
}: {
  projectId: string;
  jobId: string;
  onUpdate: (job: CsvImportJob) => void;
  onCancel?: () => void;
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
        Processing {latest.rowsTotal.toLocaleString()} records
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

      {onCancel && (
        <div className="flex justify-end mt-6">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      )}
    </Card>
  );
}

/** Shared done screen — renders final counts + error message when applicable. */
export function ImportDone({ job, onReset }: { job: CsvImportJob; onReset: () => void }) {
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
        <Button type="button" onClick={onReset}>
          Import again
        </Button>
      </div>
    </Card>
  );
}

// ─── Backfill window options ──────────────────────────────────────────────────

type BackfillWindow = 'all' | '3' | '6' | '12' | '24';

const BACKFILL_OPTIONS: Array<{ value: BackfillWindow; label: string }> = [
  { value: 'all', label: 'All time' },
  { value: '3', label: 'Last 3 months' },
  { value: '6', label: 'Last 6 months' },
  { value: '12', label: 'Last 12 months' },
  { value: '24', label: 'Last 24 months' },
];

function windowToMonths(w: BackfillWindow): number | null {
  if (w === 'all') return null;
  return parseInt(w, 10);
}

// ─── Main component ───────────────────────────────────────────────────────────

type StripeScreen = 'connect' | 'connected' | 'progress' | 'done';

export function StripeImportTab({ projectId }: { projectId: string }) {
  const { data: connection, isLoading } = useStripeConnection(projectId);
  const connectMutation = useConnectStripe(projectId);
  const disconnectMutation = useDisconnectStripe(projectId);
  const backfillMutation = useStripeBackfill(projectId);

  const [restrictedKey, setRestrictedKey] = useState('');
  const [backfillWindow, setBackfillWindow] = useState<BackfillWindow>('all');
  const [screen, setScreen] = useState<StripeScreen>('connect');
  const [backfillJob, setBackfillJob] = useState<CsvImportJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keyInputRef = useRef<HTMLInputElement | null>(null);

  // Sync the screen state when the connection data arrives.
  useEffect(() => {
    if (!connection) return;
    if (screen === 'connect' || screen === 'connected') {
      setScreen(connection.connected ? 'connected' : 'connect');
    }
  }, [connection]);

  const handleConnect = useCallback(async () => {
    setError(null);
    try {
      await connectMutation.mutateAsync(restrictedKey.trim());
      setRestrictedKey('');
      setScreen('connected');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed.');
    }
  }, [connectMutation, restrictedKey]);

  const handleDisconnect = useCallback(async () => {
    setError(null);
    try {
      await disconnectMutation.mutateAsync();
      setScreen('connect');
      setBackfillJob(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Disconnect failed.');
    }
  }, [disconnectMutation]);

  const handleBackfill = useCallback(async () => {
    setError(null);
    try {
      const months = windowToMonths(backfillWindow);
      const result = await backfillMutation.mutateAsync(months ?? undefined);
      // The backfill processor returns a jobId that maps to an ImportJob row;
      // we can poll it via the existing getImport endpoint.
      const fakeJob: CsvImportJob = {
        id: result.jobId,
        projectId,
        status: 'queued',
        filename: 'Stripe backfill',
        sizeBytes: 0,
        detectedHeaders: [],
        aiMapping: null,
        columnMapping: null,
        fireWelcomeEmails: false,
        rowsTotal: 0,
        rowsCreated: 0,
        rowsUpdated: 0,
        rowsSkipped: 0,
        rowsErrored: 0,
        startedAt: null,
        finishedAt: null,
        errorMessage: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setBackfillJob(fakeJob);
      setScreen('progress');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backfill start failed.');
    }
  }, [backfillMutation, backfillWindow, projectId]);

  const handleJobUpdate = useCallback((updated: CsvImportJob) => {
    setBackfillJob(updated);
    if (
      updated.status === 'completed' ||
      updated.status === 'failed' ||
      updated.status === 'cancelled'
    ) {
      setScreen('done');
    }
  }, []);

  const resetToConnected = useCallback(() => {
    setBackfillJob(null);
    setScreen('connected');
    setError(null);
  }, []);

  if (isLoading) {
    return (
      <div className="py-8 text-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <Card variant="paper" className="border-l-[4px] border-l-rust p-4" role="alert">
          <p className="text-sm text-charcoal">{error}</p>
        </Card>
      )}

      {screen === 'connect' && (
        <NotConnectedPanel
          restrictedKey={restrictedKey}
          onKeyChange={setRestrictedKey}
          onConnect={() => void handleConnect()}
          connecting={connectMutation.isPending}
          inputRef={keyInputRef}
        />
      )}

      {screen === 'connected' && connection?.connected && (
        <ConnectedPanel
          stripeAccountId={connection.stripeAccountId}
          lastBackfillAt={connection.lastBackfillAt}
          backfillWindow={backfillWindow}
          onBackfillWindowChange={setBackfillWindow}
          onBackfill={() => void handleBackfill()}
          backfilling={backfillMutation.isPending}
          onDisconnect={() => void handleDisconnect()}
          disconnecting={disconnectMutation.isPending}
        />
      )}

      {screen === 'progress' && backfillJob && (
        <ImportProgress projectId={projectId} jobId={backfillJob.id} onUpdate={handleJobUpdate} />
      )}

      {screen === 'done' && backfillJob && (
        <ImportDone job={backfillJob} onReset={resetToConnected} />
      )}
    </div>
  );
}

// ─── Not-connected panel ──────────────────────────────────────────────────────

function NotConnectedPanel({
  restrictedKey,
  onKeyChange,
  onConnect,
  connecting,
  inputRef,
}: {
  restrictedKey: string;
  onKeyChange: (v: string) => void;
  onConnect: () => void;
  connecting: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <Card variant="paper" className="p-6 space-y-5">
      <div>
        <div className="flex items-center gap-2 mb-1">
          <LinkIcon className="w-4 h-4 text-teal-deep" strokeWidth={1.75} />
          <h2 className="font-serif font-bold text-[20px] text-charcoal">Connect Stripe</h2>
        </div>
        <p className="text-sm text-charcoal-soft">
          Paste a read-only Stripe restricted key and we will backfill your customers, trials,
          conversions, cancellations, and payment failures.
        </p>
      </div>

      <ol className="list-decimal list-inside space-y-1 text-[13px] text-charcoal-soft pl-1">
        <li>
          Open{' '}
          <a
            href="https://dashboard.stripe.com/apikeys"
            target="_blank"
            rel="noopener noreferrer"
            className="text-teal-deep underline"
          >
            Stripe Dashboard → Developers → API keys
          </a>
        </li>
        <li>Click &ldquo;Create restricted key&rdquo;</li>
        <li>
          Grant <strong className="font-semibold text-charcoal">Read</strong> access on{' '}
          <em>Customers</em>, <em>Subscriptions</em>, and <em>Invoices</em>
        </li>
        <li>Copy the key and paste it below</li>
      </ol>

      <div className="space-y-2">
        <label
          htmlFor="stripe-restricted-key"
          className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft"
        >
          Restricted key
        </label>
        <Input
          id="stripe-restricted-key"
          type="password"
          ref={inputRef}
          placeholder="rk_live_…"
          value={restrictedKey}
          onChange={(e) => onKeyChange(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          data-testid="stripe-key-input"
        />
      </div>

      <Button type="button" disabled={connecting || !restrictedKey.trim()} onClick={onConnect}>
        {connecting ? 'Connecting…' : 'Connect Stripe'}
      </Button>
    </Card>
  );
}

// ─── Connected panel ──────────────────────────────────────────────────────────

function ConnectedPanel({
  stripeAccountId,
  lastBackfillAt,
  backfillWindow,
  onBackfillWindowChange,
  onBackfill,
  backfilling,
  onDisconnect,
  disconnecting,
}: {
  stripeAccountId: string;
  lastBackfillAt: string | null;
  backfillWindow: BackfillWindow;
  onBackfillWindowChange: (v: BackfillWindow) => void;
  onBackfill: () => void;
  backfilling: boolean;
  onDisconnect: () => void;
  disconnecting: boolean;
}) {
  const lastBackfillDisplay = lastBackfillAt
    ? DateTime.fromISO(lastBackfillAt).toLocaleString(DateTime.DATETIME_MED)
    : 'Never';

  return (
    <Card variant="paper" className="p-6 space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <CheckCircle2 className="w-4 h-4 text-teal-deep" strokeWidth={1.75} />
            <h2 className="font-serif font-bold text-[20px] text-charcoal">Stripe connected</h2>
          </div>
          <p className="text-[13px] text-charcoal-soft font-mono">{stripeAccountId}</p>
          <p className="text-[13px] text-charcoal-soft mt-1">
            Last backfill: <span className="text-charcoal">{lastBackfillDisplay}</span>
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          disabled={disconnecting}
          onClick={onDisconnect}
          className="shrink-0"
          data-testid="disconnect-button"
        >
          <Unlink className="w-4 h-4 mr-1.5" strokeWidth={1.75} />
          {disconnecting ? 'Disconnecting…' : 'Disconnect'}
        </Button>
      </div>

      <div className="space-y-2">
        <label
          htmlFor="backfill-window"
          className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft"
        >
          Import window
        </label>
        <Select
          value={backfillWindow}
          onValueChange={(v) => onBackfillWindowChange(v as BackfillWindow)}
        >
          <SelectTrigger id="backfill-window" data-testid="backfill-window-select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BACKFILL_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Button
        type="button"
        disabled={backfilling}
        onClick={onBackfill}
        data-testid="import-customers-button"
      >
        {backfilling ? 'Starting…' : 'Import my customers'}
      </Button>

      <p className="text-[12px] text-charcoal-soft leading-relaxed">
        Stripe gives us signups, trials, conversions, cancellations, and payment failures. Product-
        usage events (feature used, limits hit) still need the SDK.
      </p>
    </Card>
  );
}
