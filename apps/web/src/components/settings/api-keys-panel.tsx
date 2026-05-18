/**
 * API keys table (Phase Dev1).
 *
 * Renders rows for every key returned by `GET /api/projects/:projectId/api-keys`
 * and lets the founder create a new one or revoke an existing active one.
 * Matches the table layout used by `KeyActionsSection`: a grid header strip
 * over `grid-cols-12` rows inside a `border-line rounded-card` shell.
 *
 *  - Loading: skeleton of three rows with the same heights as a live row
 *  - Error:  inline error card with a Retry button
 *  - Empty:  "Create your first key" CTA, large primary button
 *  - Otherwise: rendered table + "Create new key" toolbar action
 *
 * Revoke flow opens a confirmation dialog and performs an optimistic mark to
 * `revoked`. On error we roll back the row state.
 */
import { useState } from 'react';
import { DateTime } from 'luxon';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Pill } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Eyebrow } from '@/components/ui/eyebrow';
import { DataCard } from '@/components/mobile/data-card';
import { useIsBelow } from '@/lib/viewport';
import { revokeApiKey, maskedKeyDisplay, type ApiKeyListItem } from '@/lib/api-keys-client';

interface ApiKeysPanelProps {
  projectId: string;
  keys: ApiKeyListItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onChange: (next: ApiKeyListItem[]) => void;
  onCreateClick: () => void;
}

function relativeTime(iso: string | null): string {
  if (!iso) return 'never';
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid) return iso;
  return dt.toRelative() ?? iso;
}

// ── Confirm-revoke dialog ────────────────────────────────────────────────────

interface ConfirmRevokeDialogProps {
  apiKey: ApiKeyListItem | null;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function ConfirmRevokeDialog({
  apiKey,
  submitting,
  error,
  onCancel,
  onConfirm,
}: ConfirmRevokeDialogProps) {
  return (
    <Dialog
      open={apiKey !== null}
      onOpenChange={(next) => {
        if (!submitting && !next) onCancel();
      }}
    >
      <DialogContent
        className="md:bg-paper md:border-[1.5px] md:border-charcoal md:rounded-card md:max-w-[480px] px-5 pb-5 md:px-6 md:pb-6"
        aria-label="Confirm revoke API key"
      >
        <DialogHeader>
          <DialogTitle className="font-serif font-bold text-[20px] [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Revoke key?
          </DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft">
            {apiKey ? (
              <>
                Any backend still using <span className="font-medium">{apiKey.name}</span> (ending
                in <code className="font-mono">{apiKey.last4}</code>) will start receiving 401
                errors. This cannot be undone.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p className="text-sm text-rust mt-2" role="alert">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="touch"
            onClick={onCancel}
            disabled={submitting}
            aria-label="Cancel revoke"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="touch"
            onClick={onConfirm}
            disabled={submitting}
            aria-label="Confirm revoke"
          >
            {submitting ? 'Revoking…' : 'Revoke key'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Row ──────────────────────────────────────────────────────────────────────

interface KeyRowProps {
  apiKey: ApiKeyListItem;
  onRevokeClick: (apiKey: ApiKeyListItem) => void;
}

function KeyRow({ apiKey, onRevokeClick }: KeyRowProps) {
  const masked = maskedKeyDisplay(apiKey.last4);

  return (
    <div className="grid grid-cols-12 items-center gap-3 px-5 py-3 hover:bg-cream border-b-[1.5px] border-line last:border-b-0">
      <div className="col-span-3 min-w-0">
        <p className="font-medium text-[13px] text-charcoal truncate" title={apiKey.name}>
          {apiKey.name}
        </p>
      </div>
      <div className="col-span-4">
        <code
          className="font-mono text-[12px] text-charcoal-soft"
          title={`Display only — actual key never re-shown. Ends in ${apiKey.last4}.`}
        >
          {masked}
        </code>
      </div>
      <div className="col-span-2">
        <p className="text-[12px] text-charcoal-soft font-mono">
          {relativeTime(apiKey.lastUsedAt)}
        </p>
      </div>
      <div className="col-span-2">
        {apiKey.status === 'revoked' ? (
          <Pill variant="skipped" className="text-[10px]">
            Revoked
          </Pill>
        ) : (
          <Pill variant="approved" className="text-[10px]">
            Active
          </Pill>
        )}
      </div>
      <div className="col-span-1 flex items-center justify-end">
        {apiKey.status === 'active' ? (
          <button
            type="button"
            onClick={() => onRevokeClick(apiKey)}
            className="text-xs font-mono text-rust hover:opacity-70"
            aria-label={`Revoke ${apiKey.name}`}
          >
            Revoke
          </button>
        ) : (
          <span
            className="text-[11px] font-mono text-charcoal-soft"
            aria-label="Already revoked"
            title="Already revoked"
          >
            —
          </span>
        )}
      </div>
    </div>
  );
}

// Mobile (<md) variant — stacks the same data as a vertical card with the
// revoke action docked top-right. Uses the M0 <DataCard> primitive.
function KeyCard({ apiKey, onRevokeClick }: KeyRowProps) {
  const masked = maskedKeyDisplay(apiKey.last4);
  const isActive = apiKey.status === 'active';
  return (
    <DataCard>
      <DataCard.Primary>{apiKey.name}</DataCard.Primary>
      <DataCard.Secondary>
        <code
          className="font-mono text-[12px] text-charcoal-soft break-all"
          title={`Display only — actual key never re-shown. Ends in ${apiKey.last4}.`}
        >
          {masked}
        </code>
      </DataCard.Secondary>
      <div className="flex items-center justify-between gap-3 mt-1">
        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-charcoal-soft">
          Last used {relativeTime(apiKey.lastUsedAt)}
        </span>
        {isActive ? (
          <Pill variant="approved" className="text-[10px]">
            Active
          </Pill>
        ) : (
          <Pill variant="skipped" className="text-[10px]">
            Revoked
          </Pill>
        )}
      </div>
      <DataCard.Actions>
        {isActive ? (
          <Button
            type="button"
            variant="ghost"
            size="touch"
            onClick={() => onRevokeClick(apiKey)}
            className="text-rust font-mono text-[11px] uppercase tracking-[0.12em]"
            aria-label={`Revoke ${apiKey.name}`}
          >
            Revoke
          </Button>
        ) : null}
      </DataCard.Actions>
    </DataCard>
  );
}

// ── Skeleton row ─────────────────────────────────────────────────────────────

function SkeletonRow() {
  return (
    <div className="grid grid-cols-12 items-center gap-3 px-5 py-3 border-b-[1.5px] border-line last:border-b-0">
      <div className="col-span-3">
        <Skeleton className="h-[14px] w-3/4" />
      </div>
      <div className="col-span-4">
        <Skeleton className="h-[14px] w-32" />
      </div>
      <div className="col-span-2">
        <Skeleton className="h-[12px] w-16" />
      </div>
      <div className="col-span-2">
        <Skeleton className="h-[22px] w-16 rounded-pill" />
      </div>
      <div className="col-span-1 flex justify-end">
        <Skeleton className="h-[14px] w-12" />
      </div>
    </div>
  );
}

// ── Main panel ───────────────────────────────────────────────────────────────

export function ApiKeysPanel({
  projectId,
  keys,
  loading,
  error,
  onRetry,
  onChange,
  onCreateClick,
}: ApiKeysPanelProps) {
  const isMobile = useIsBelow('md');
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyListItem | null>(null);
  const [revokeSubmitting, setRevokeSubmitting] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  async function handleConfirmRevoke() {
    if (!revokeTarget) return;
    setRevokeError(null);
    setRevokeSubmitting(true);

    // Optimistic remove — the founder asked for revoked keys to disappear
    // from the UI entirely (they're still persisted server-side for audit).
    // Keep previous state so we can roll back on failure.
    const prev = keys;
    const optimistic = keys.filter((k) => k.id !== revokeTarget.id);
    onChange(optimistic);

    try {
      await revokeApiKey(projectId, revokeTarget.id);
      setRevokeTarget(null);
    } catch (err) {
      // Roll back and surface the error inline in the dialog.
      onChange(prev);
      setRevokeError(err instanceof Error ? err.message : 'Failed to revoke key');
    } finally {
      setRevokeSubmitting(false);
    }
  }

  function handleCancelRevoke() {
    setRevokeTarget(null);
    setRevokeError(null);
  }

  // ── Loading ──
  if (loading) {
    return (
      <PanelShell
        title="Ingest API keys"
        description="Keys your backend uses to call /v1/users and /v1/events."
        action={null}
      >
        <div
          className="border-[1.5px] border-line rounded-card overflow-hidden"
          aria-busy="true"
          aria-label="Loading API keys"
        >
          <HeaderRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </PanelShell>
    );
  }

  // ── Error ──
  if (error) {
    return (
      <PanelShell
        title="Ingest API keys"
        description="Keys your backend uses to call /v1/users and /v1/events."
        action={null}
      >
        <div
          className="rounded-card border-[1.5px] border-rust/40 bg-rust/5 p-4 space-y-3"
          role="alert"
        >
          <p className="text-[13px] font-medium text-charcoal">Couldn&apos;t load API keys.</p>
          <p className="text-[12px] font-mono text-charcoal-soft">{error}</p>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onRetry}
            aria-label="Retry loading API keys"
          >
            Retry
          </Button>
        </div>
      </PanelShell>
    );
  }

  // ── Empty ──
  if (keys.length === 0) {
    return (
      <PanelShell
        title="Ingest API keys"
        description="Keys your backend uses to call /v1/users and /v1/events."
        action={null}
      >
        <div className="rounded-card border-[1.5px] border-dashed border-line bg-cream-warm/40 px-6 py-8 text-center space-y-3">
          <p className="text-[14px] text-charcoal">No API keys yet.</p>
          <p className="text-[12px] text-charcoal-soft">
            You&apos;ll need one to point the SDK or a raw <code className="font-mono">curl</code>{' '}
            at this project.
          </p>
          <Button
            type="button"
            variant="primary"
            onClick={onCreateClick}
            aria-label="Create your first API key"
          >
            Create your first key
          </Button>
        </div>
      </PanelShell>
    );
  }

  // ── Loaded ──
  return (
    <PanelShell
      title="API keys"
      description="Keys your backend uses to call /v1/users and /v1/events."
      action={
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={onCreateClick}
          aria-label="Create new API key"
        >
          Create new key
        </Button>
      }
    >
      {isMobile ? (
        <ul className="space-y-3" aria-label="API keys">
          {keys.map((k) => (
            <li key={k.id}>
              <KeyCard apiKey={k} onRevokeClick={setRevokeTarget} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="border-[1.5px] border-line rounded-card overflow-hidden">
          <HeaderRow />
          {keys.map((k) => (
            <KeyRow key={k.id} apiKey={k} onRevokeClick={setRevokeTarget} />
          ))}
        </div>
      )}

      <ConfirmRevokeDialog
        apiKey={revokeTarget}
        submitting={revokeSubmitting}
        error={revokeError}
        onCancel={handleCancelRevoke}
        onConfirm={() => {
          void handleConfirmRevoke();
        }}
      />
    </PanelShell>
  );
}

// ── Local helpers ────────────────────────────────────────────────────────────

function HeaderRow() {
  return (
    <div className="grid grid-cols-12 gap-3 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
      <div className="col-span-3">Name</div>
      <div className="col-span-4">Key</div>
      <div className="col-span-2">Last used</div>
      <div className="col-span-2">Status</div>
      <div className="col-span-1 text-right" />
    </div>
  );
}

interface PanelShellProps {
  title: string;
  description: string;
  action: React.ReactNode;
  children: React.ReactNode;
}

function PanelShell({ title, description, action, children }: PanelShellProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Eyebrow tone="rust" prefix="arrow">
            Ingest keys
          </Eyebrow>
          <h3 className="font-serif font-bold text-[18px] text-charcoal [font-variation-settings:'opsz'_18,'SOFT'_50]">
            {title}
          </h3>
          <p className="text-[12px] text-charcoal-soft">{description}</p>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </div>
  );
}
