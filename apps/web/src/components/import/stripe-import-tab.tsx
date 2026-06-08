/**
 * StripeImportTab — the Stripe tab rendered inside the /projects/import route.
 *
 * States:
 *   1. Not connected → password-masked key input + instructions + Connect button.
 *   2. Connected     → account info, optional backfill-window select, "Import my
 *                       customers" button. A revoked key surfaces a warning and
 *                       a Reconnect action that re-shows the key input.
 *   3. During/after backfill → shared ProgressScreen / DoneScreen (the SAME
 *                       components the CSV wizard uses, from
 *                       `import-progress-screens.tsx`).
 *
 * The Stripe backfill processor records error COUNTS but not per-row
 * `ImportRowError` entries, so DoneScreen is rendered with
 * `showErrorCsv={false}` — a "Download error CSV" link would otherwise serve
 * an empty file.
 *
 * UI primitives only — no native <select> or <input> directly in feature code.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { CheckCircle2, AlertTriangle, Link as LinkIcon, Unlink } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { cancelImport, type CsvImportJob } from '@/lib/imports-client';
import { ProgressScreen, DoneScreen } from './import-progress-screens';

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
  // When a revoked-key connection prompts a reconnect we show the key input
  // even though the connection row still exists.
  const [forceReconnect, setForceReconnect] = useState(false);
  const keyInputRef = useRef<HTMLInputElement | null>(null);

  const isRevoked = connection?.connected === true && connection.status === 'revoked';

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
      setForceReconnect(false);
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

  const handleCancelBackfill = useCallback(() => {
    if (!backfillJob) return;
    // The backend processor honors the `cancelled` status between batches.
    void cancelImport(projectId, backfillJob.id).catch(() => undefined);
  }, [projectId, backfillJob]);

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

      {(screen === 'connect' || (screen === 'connected' && forceReconnect)) && (
        <NotConnectedPanel
          restrictedKey={restrictedKey}
          onKeyChange={setRestrictedKey}
          onConnect={() => void handleConnect()}
          connecting={connectMutation.isPending}
          inputRef={keyInputRef}
          reconnect={forceReconnect}
        />
      )}

      {screen === 'connected' && !forceReconnect && connection?.connected && (
        <ConnectedPanel
          stripeAccountId={connection.stripeAccountId}
          lastBackfillAt={connection.lastBackfillAt}
          revoked={isRevoked}
          backfillWindow={backfillWindow}
          onBackfillWindowChange={setBackfillWindow}
          onBackfill={() => void handleBackfill()}
          backfilling={backfillMutation.isPending}
          onReconnect={() => {
            setError(null);
            setForceReconnect(true);
          }}
          onDisconnect={() => void handleDisconnect()}
          disconnecting={disconnectMutation.isPending}
        />
      )}

      {screen === 'progress' && backfillJob && (
        <ProgressScreen
          projectId={projectId}
          jobId={backfillJob.id}
          onUpdate={handleJobUpdate}
          onCancel={handleCancelBackfill}
          unitLabel="records"
        />
      )}

      {screen === 'done' && backfillJob && (
        <DoneScreen
          projectId={projectId}
          job={backfillJob}
          onReset={resetToConnected}
          showErrorCsv={false}
          resetLabel="Import again"
        />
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
  reconnect = false,
}: {
  restrictedKey: string;
  onKeyChange: (v: string) => void;
  onConnect: () => void;
  connecting: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  reconnect?: boolean;
}) {
  return (
    <Card variant="paper" className="p-6 space-y-5">
      <div>
        <div className="flex items-center gap-2 mb-1">
          <LinkIcon className="w-4 h-4 text-teal-deep" strokeWidth={1.75} />
          <h2 className="font-serif font-bold text-[20px] text-charcoal">
            {reconnect ? 'Reconnect Stripe' : 'Connect Stripe'}
          </h2>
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
            href="https://dashboard.stripe.com/apikeys/create"
            target="_blank"
            rel="noopener noreferrer"
            className="text-teal-deep underline"
          >
            Stripe Dashboard → Developers → API keys
          </a>{' '}
          and click <strong className="font-semibold text-charcoal">Create restricted key</strong>
        </li>
        <li>
          For &ldquo;How will you be using this key?&rdquo; choose{' '}
          <em>Providing this key to a third-party application</em>
        </li>
        <li>
          Name it <em>Vibefollow</em>, add any URL, then tick{' '}
          <em>Customize permissions for this key</em>
        </li>
        <li>
          Set <strong className="font-semibold text-charcoal">Read</strong> on <em>Customers</em>{' '}
          (Core) and switch the entire <em>Billing</em> section to{' '}
          <strong className="font-semibold text-charcoal">Read</strong> — that covers Subscriptions
          and Invoices in one click
        </li>
        <li>Create the key, then copy and paste it below (starts with &ldquo;rk_&rdquo;)</li>
      </ol>
      <p className="text-[12px] text-charcoal-soft/80 pl-1">
        It&rsquo;s read-only — Vibefollow can never modify your Stripe data. Use a test-mode key to
        try it against sandbox data first.
      </p>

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
        {connecting ? 'Connecting…' : reconnect ? 'Reconnect Stripe' : 'Connect Stripe'}
      </Button>
    </Card>
  );
}

// ─── Connected panel ──────────────────────────────────────────────────────────

function ConnectedPanel({
  stripeAccountId,
  lastBackfillAt,
  revoked,
  backfillWindow,
  onBackfillWindowChange,
  onBackfill,
  backfilling,
  onReconnect,
  onDisconnect,
  disconnecting,
}: {
  stripeAccountId: string;
  lastBackfillAt: string | null;
  revoked: boolean;
  backfillWindow: BackfillWindow;
  onBackfillWindowChange: (v: BackfillWindow) => void;
  onBackfill: () => void;
  backfilling: boolean;
  onReconnect: () => void;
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
            {revoked ? (
              <AlertTriangle className="w-4 h-4 text-rust" strokeWidth={1.75} />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-teal-deep" strokeWidth={1.75} />
            )}
            <h2 className="font-serif font-bold text-[20px] text-charcoal">
              {revoked ? 'Stripe key revoked' : 'Stripe connected'}
            </h2>
          </div>
          {stripeAccountId ? (
            <p className="text-[13px] text-charcoal-soft font-mono">{stripeAccountId}</p>
          ) : null}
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

      {revoked && (
        <div
          className="border-l-[4px] border-l-rust bg-rust/5 px-4 py-3 rounded"
          role="alert"
          data-testid="revoked-warning"
        >
          <p className="text-[13px] text-charcoal">
            Your Stripe key was revoked or is no longer valid. Reconnect with a fresh restricted key
            to import again.
          </p>
        </div>
      )}

      {revoked ? (
        <Button type="button" onClick={onReconnect} data-testid="reconnect-button">
          <LinkIcon className="w-4 h-4 mr-1.5" strokeWidth={1.75} />
          Reconnect
        </Button>
      ) : (
        <>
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
        </>
      )}

      <p className="text-[12px] text-charcoal-soft leading-relaxed">
        Stripe gives us signups, trials, conversions, cancellations, and payment failures. Product-
        usage events (feature used, limits hit) still need the SDK.
      </p>
    </Card>
  );
}
