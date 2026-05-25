/**
 * Webhook endpoints table.
 *
 * Sibling of `ApiKeysPanel`. Owns the in-component lifecycle for fetching,
 * loading, error, and empty states, and surfaces the mutation flows
 * (create, enable/disable, delete, view deliveries). Endpoints are listed
 * oldest-first to match the backend ordering and stable IDs.
 *
 *  - Loading: 3-row skeleton matching the live row's grid layout
 *  - Error:   inline error card with Retry
 *  - Empty:   "No webhook endpoints yet" CTA + Create button
 *  - Loaded:  grid table + row menu (Disable/Enable, Delete, View deliveries)
 *
 * Disable / Delete each go through a confirmation dialog with optimistic
 * mutation and explicit rollback on failure. The deliveries drawer mounts as
 * a sibling so the row click handler can scope it to the right endpoint.
 */
import { useCallback, useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Pill } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Eyebrow } from '@/components/ui/eyebrow';
import { DataCard } from '@/components/mobile/data-card';
import { useIsBelow } from '@/lib/viewport';
import {
  deleteWebhookEndpoint,
  listWebhookEndpoints,
  updateWebhookEndpoint,
  type IssuedWebhookEndpoint,
  type WebhookEndpointListItem,
} from '@/lib/webhooks-client';
import { CreateWebhookDialog } from './create-webhook-dialog';
import { RevealSigningSecretDialog } from './reveal-signing-secret-dialog';
import { DeliveriesDrawer } from './deliveries-drawer';

interface WebhooksPanelProps {
  projectId: string;
}

function relativeTime(iso: string | null): string {
  if (!iso) return 'never';
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid) return iso;
  return dt.toRelative() ?? iso;
}

/**
 * Renders the events list as a row of pills, or a single "All events" pill
 * when the endpoint's `events[]` is empty (= subscribe to all).
 */
function EventsCell({ events }: { events: string[] }) {
  if (events.length === 0) {
    return (
      <Pill variant="approved" className="text-[10px]">
        All events
      </Pill>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {events.map((e) => (
        <Pill key={e} variant="sent" className="text-[10px] font-mono normal-case tracking-normal">
          {e}
        </Pill>
      ))}
    </div>
  );
}

// ── Confirm-disable dialog ───────────────────────────────────────────────────

interface ConfirmDisableDialogProps {
  endpoint: WebhookEndpointListItem | null;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function ConfirmDisableDialog({
  endpoint,
  submitting,
  error,
  onCancel,
  onConfirm,
}: ConfirmDisableDialogProps) {
  return (
    <Dialog
      open={endpoint !== null}
      onOpenChange={(next) => {
        if (!submitting && !next) onCancel();
      }}
    >
      <DialogContent
        className="md:bg-paper md:border-[1.5px] md:border-charcoal md:rounded-card md:max-w-[480px] px-5 pb-5 md:px-6 md:pb-6"
        aria-label="Confirm disable webhook endpoint"
      >
        <DialogHeader>
          <DialogTitle className="font-serif font-bold text-[20px] [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Disable endpoint?
          </DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft">
            {endpoint ? (
              <>
                Vibefollow will stop POSTing events to{' '}
                <code className="font-mono break-all">{endpoint.url}</code>. You can re-enable it
                later — the signing secret is preserved.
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
            aria-label="Cancel disable"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="touch"
            onClick={onConfirm}
            disabled={submitting}
            aria-label="Confirm disable"
          >
            {submitting ? 'Disabling…' : 'Disable endpoint'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Confirm-delete dialog ────────────────────────────────────────────────────

interface ConfirmDeleteDialogProps {
  endpoint: WebhookEndpointListItem | null;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function ConfirmDeleteDialog({
  endpoint,
  submitting,
  error,
  onCancel,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  return (
    <Dialog
      open={endpoint !== null}
      onOpenChange={(next) => {
        if (!submitting && !next) onCancel();
      }}
    >
      <DialogContent
        className="md:bg-paper md:border-[1.5px] md:border-charcoal md:rounded-card md:max-w-[480px] px-5 pb-5 md:px-6 md:pb-6"
        aria-label="Confirm delete webhook endpoint"
      >
        <DialogHeader>
          <DialogTitle className="font-serif font-bold text-[20px] [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Delete endpoint?
          </DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft">
            {endpoint ? (
              <>
                The endpoint and its entire delivery history will be removed permanently. Future
                events for <code className="font-mono break-all">{endpoint.url}</code> will not be
                sent. This cannot be undone.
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
            aria-label="Cancel delete"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="touch"
            onClick={onConfirm}
            disabled={submitting}
            aria-label="Confirm delete"
          >
            {submitting ? 'Deleting…' : 'Delete endpoint'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Row ──────────────────────────────────────────────────────────────────────

interface EndpointRowProps {
  endpoint: WebhookEndpointListItem;
  onView: (endpoint: WebhookEndpointListItem) => void;
  onToggle: (endpoint: WebhookEndpointListItem) => void;
  onDelete: (endpoint: WebhookEndpointListItem) => void;
}

// Mobile (<md) DataCard variant — URL primary, events + status secondary,
// kebab menu docked top-right. Tap on the body opens deliveries; menu has
// the same actions as the desktop row.
function EndpointCard({ endpoint, onView, onToggle, onDelete }: EndpointRowProps) {
  const isActive = endpoint.status === 'active';
  return (
    <DataCard onClick={() => onView(endpoint)} ariaLabel={`View deliveries for ${endpoint.url}`}>
      <DataCard.Primary>
        <code className="font-mono text-[13px] text-charcoal break-all" title={endpoint.url}>
          {endpoint.url}
        </code>
      </DataCard.Primary>
      <DataCard.Secondary>Created {relativeTime(endpoint.createdAt)}</DataCard.Secondary>
      <div className="flex items-center justify-between gap-3 mt-1 flex-wrap">
        <EventsCell events={endpoint.events} />
        {isActive ? (
          <Pill variant="approved" className="text-[10px]">
            Active
          </Pill>
        ) : (
          <Pill variant="skipped" className="text-[10px]">
            Disabled
          </Pill>
        )}
      </div>
      <DataCard.Actions>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="h-11 w-11 grid place-items-center text-charcoal-soft hover:text-charcoal hover:bg-cream-warm rounded-pill"
              aria-label={`Open actions for ${endpoint.url}`}
            >
              <span aria-hidden="true" className="text-[16px] leading-none">
                ⋮
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="bg-paper border-[1.5px] border-charcoal rounded-card min-w-[180px]"
          >
            <DropdownMenuItem
              onSelect={() => onView(endpoint)}
              className="text-[13px] text-charcoal hover:bg-cream-warm cursor-pointer"
            >
              View deliveries…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => onToggle(endpoint)}
              className="text-[13px] text-charcoal hover:bg-cream-warm cursor-pointer"
            >
              {isActive ? 'Disable' : 'Enable'}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => onDelete(endpoint)}
              className="text-[13px] text-rust hover:bg-rust/10 cursor-pointer"
            >
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </DataCard.Actions>
    </DataCard>
  );
}

function EndpointRow({ endpoint, onView, onToggle, onDelete }: EndpointRowProps) {
  const isActive = endpoint.status === 'active';

  return (
    <div
      role="row"
      className="grid grid-cols-12 items-center gap-3 px-5 py-3 hover:bg-cream border-b-[1.5px] border-line last:border-b-0"
    >
      {/* Clicking the URL cell opens the deliveries drawer — quickest path
          for the most common founder action (inspecting recent deliveries). */}
      <button
        type="button"
        onClick={() => onView(endpoint)}
        className="col-span-5 min-w-0 text-left hover:opacity-80"
        aria-label={`View deliveries for ${endpoint.url}`}
      >
        <code className="font-mono text-[12px] text-charcoal truncate block" title={endpoint.url}>
          {endpoint.url}
        </code>
        <p className="text-[11px] font-mono text-charcoal-soft mt-0.5">
          Created {relativeTime(endpoint.createdAt)}
        </p>
      </button>
      <div className="col-span-4 min-w-0">
        <EventsCell events={endpoint.events} />
      </div>
      <div className="col-span-2">
        {isActive ? (
          <Pill variant="approved" className="text-[10px]">
            Active
          </Pill>
        ) : (
          <Pill variant="skipped" className="text-[10px]">
            Disabled
          </Pill>
        )}
      </div>
      <div className="col-span-1 flex items-center justify-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="h-7 w-7 grid place-items-center text-charcoal-soft hover:text-charcoal hover:bg-cream-warm rounded-pill"
              aria-label={`Open actions for ${endpoint.url}`}
            >
              <span aria-hidden="true" className="text-[16px] leading-none">
                ⋮
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="bg-paper border-[1.5px] border-charcoal rounded-card min-w-[180px]"
          >
            <DropdownMenuItem
              onSelect={() => onView(endpoint)}
              className="text-[13px] text-charcoal hover:bg-cream-warm cursor-pointer"
            >
              View deliveries…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => onToggle(endpoint)}
              className="text-[13px] text-charcoal hover:bg-cream-warm cursor-pointer"
            >
              {isActive ? 'Disable' : 'Enable'}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => onDelete(endpoint)}
              className="text-[13px] text-rust hover:bg-rust/10 cursor-pointer"
            >
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

// ── Skeleton row ─────────────────────────────────────────────────────────────

function SkeletonRow() {
  return (
    <div className="grid grid-cols-12 items-center gap-3 px-5 py-3 border-b-[1.5px] border-line last:border-b-0">
      <div className="col-span-5 space-y-1.5">
        <Skeleton className="h-[14px] w-3/4" />
        <Skeleton className="h-[10px] w-1/3" />
      </div>
      <div className="col-span-4 flex gap-1.5">
        <Skeleton className="h-[22px] w-20 rounded-pill" />
        <Skeleton className="h-[22px] w-20 rounded-pill" />
      </div>
      <div className="col-span-2">
        <Skeleton className="h-[22px] w-16 rounded-pill" />
      </div>
      <div className="col-span-1 flex justify-end">
        {/* Match the real EndpointRow action menu (28×28 rounded-pill
            at line 354-362) so the row's vertical extent doesn't shift
            when the button paints in. */}
        <Skeleton className="h-7 w-7 rounded-pill" />
      </div>
    </div>
  );
}

// ── Main panel ───────────────────────────────────────────────────────────────

export function WebhooksPanel({ projectId }: WebhooksPanelProps) {
  const isMobile = useIsBelow('md');
  const [endpoints, setEndpoints] = useState<WebhookEndpointListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [revealIssued, setRevealIssued] = useState<IssuedWebhookEndpoint | null>(null);
  const [drawerEndpoint, setDrawerEndpoint] = useState<WebhookEndpointListItem | null>(null);

  const [disableTarget, setDisableTarget] = useState<WebhookEndpointListItem | null>(null);
  const [disableSubmitting, setDisableSubmitting] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<WebhookEndpointListItem | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listWebhookEndpoints(projectId)
      .then((rows) => {
        if (cancelled) return;
        setEndpoints(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load webhook endpoints');
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    const cancel = load();
    return cancel;
  }, [load]);

  function handleIssued(issued: IssuedWebhookEndpoint) {
    // Append (oldest-first ordering matches backend). Show the reveal dialog
    // immediately so the founder captures the one-time plaintext.
    setEndpoints((prev) => [
      ...prev,
      {
        id: issued.id,
        projectId: issued.projectId,
        url: issued.url,
        events: issued.events,
        status: issued.status,
        createdAt: issued.createdAt,
        updatedAt: issued.updatedAt,
        disabledAt: issued.disabledAt,
      },
    ]);
    setRevealIssued(issued);
  }

  async function handleConfirmDisable() {
    const target = disableTarget;
    if (!target) return;
    setDisableError(null);
    setDisableSubmitting(true);

    const nextStatus: 'active' | 'disabled' = target.status === 'active' ? 'disabled' : 'active';
    const prev = endpoints;
    const optimistic = endpoints.map((e) =>
      e.id === target.id ? { ...e, status: nextStatus } : e,
    );
    setEndpoints(optimistic);

    try {
      const updated = await updateWebhookEndpoint(projectId, target.id, { status: nextStatus });
      setEndpoints((rows) => rows.map((e) => (e.id === updated.id ? updated : e)));
      setDisableTarget(null);
    } catch (err) {
      setEndpoints(prev);
      setDisableError(err instanceof Error ? err.message : 'Failed to update endpoint');
    } finally {
      setDisableSubmitting(false);
    }
  }

  async function handleConfirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    setDeleteError(null);
    setDeleteSubmitting(true);

    const prev = endpoints;
    const optimistic = endpoints.filter((e) => e.id !== target.id);
    setEndpoints(optimistic);

    try {
      await deleteWebhookEndpoint(projectId, target.id);
      setDeleteTarget(null);
      // If the drawer was open for the just-deleted endpoint, close it too —
      // continuing to poll deliveries for a deleted endpoint would 404.
      if (drawerEndpoint?.id === target.id) {
        setDrawerEndpoint(null);
      }
    } catch (err) {
      setEndpoints(prev);
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete endpoint');
    } finally {
      setDeleteSubmitting(false);
    }
  }

  function handleToggle(endpoint: WebhookEndpointListItem) {
    // Re-enable doesn't need a confirmation — it's a no-cost flip. Only the
    // "Disable" direction goes through the confirm dialog.
    if (endpoint.status === 'disabled') {
      void enableEndpoint(endpoint);
      return;
    }
    setDisableTarget(endpoint);
  }

  async function enableEndpoint(endpoint: WebhookEndpointListItem) {
    const prev = endpoints;
    setEndpoints((rows) =>
      rows.map((e) => (e.id === endpoint.id ? { ...e, status: 'active' as const } : e)),
    );
    try {
      const updated = await updateWebhookEndpoint(projectId, endpoint.id, { status: 'active' });
      setEndpoints((rows) => rows.map((e) => (e.id === updated.id ? updated : e)));
    } catch {
      setEndpoints(prev);
    }
  }

  // ── Loading ──
  if (loading) {
    return (
      <PanelShell
        title="Webhook endpoints"
        description="Subscribe your backend to delivery events from Vibefollow."
        action={null}
      >
        <div
          className="border-[1.5px] border-line rounded-card overflow-hidden"
          aria-busy="true"
          aria-label="Loading webhook endpoints"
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
        title="Webhook endpoints"
        description="Subscribe your backend to delivery events from Vibefollow."
        action={null}
      >
        <div
          className="rounded-card border-[1.5px] border-rust/40 bg-rust/5 p-4 space-y-3"
          role="alert"
        >
          <p className="text-[13px] font-medium text-charcoal">
            Couldn&apos;t load webhook endpoints.
          </p>
          <p className="text-[12px] font-mono text-charcoal-soft">{error}</p>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => load()}
            aria-label="Retry loading webhook endpoints"
          >
            Retry
          </Button>
        </div>
      </PanelShell>
    );
  }

  // ── Empty ──
  if (endpoints.length === 0) {
    return (
      <>
        <PanelShell
          title="Webhook endpoints"
          description="Subscribe your backend to delivery events from Vibefollow."
          action={null}
        >
          <div className="rounded-card border-[1.5px] border-dashed border-line bg-cream-warm/40 px-6 py-8 text-center space-y-3">
            <p className="text-[14px] text-charcoal">No webhook endpoints yet.</p>
            <p className="text-[12px] text-charcoal-soft">
              Add one to receive <code className="font-mono">email.opened</code>,{' '}
              <code className="font-mono">email.replied</code>,{' '}
              <code className="font-mono">email.unsubscribed</code> and other events on your
              backend.
            </p>
            <Button
              type="button"
              variant="primary"
              onClick={() => setCreateOpen(true)}
              aria-label="Create your first webhook endpoint"
            >
              Create endpoint
            </Button>
          </div>
        </PanelShell>

        <CreateWebhookDialog
          projectId={projectId}
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          onIssued={handleIssued}
        />
        <RevealSigningSecretDialog issued={revealIssued} onClose={() => setRevealIssued(null)} />
      </>
    );
  }

  // ── Loaded ──
  return (
    <PanelShell
      title="Webhook endpoints"
      description="Subscribe your backend to delivery events from Vibefollow."
      action={
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => setCreateOpen(true)}
          aria-label="Create new webhook endpoint"
        >
          Create endpoint
        </Button>
      }
    >
      {isMobile ? (
        <ul className="space-y-3" aria-label="Webhook endpoints">
          {endpoints.map((e) => (
            <li key={e.id}>
              <EndpointCard
                endpoint={e}
                onView={setDrawerEndpoint}
                onToggle={handleToggle}
                onDelete={setDeleteTarget}
              />
            </li>
          ))}
        </ul>
      ) : (
        <div className="border-[1.5px] border-line rounded-card overflow-hidden" role="table">
          <HeaderRow />
          {endpoints.map((e) => (
            <EndpointRow
              key={e.id}
              endpoint={e}
              onView={setDrawerEndpoint}
              onToggle={handleToggle}
              onDelete={setDeleteTarget}
            />
          ))}
        </div>
      )}

      <ConfirmDisableDialog
        endpoint={disableTarget}
        submitting={disableSubmitting}
        error={disableError}
        onCancel={() => {
          setDisableTarget(null);
          setDisableError(null);
        }}
        onConfirm={() => {
          void handleConfirmDisable();
        }}
      />

      <ConfirmDeleteDialog
        endpoint={deleteTarget}
        submitting={deleteSubmitting}
        error={deleteError}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
      />

      <CreateWebhookDialog
        projectId={projectId}
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onIssued={handleIssued}
      />

      <RevealSigningSecretDialog issued={revealIssued} onClose={() => setRevealIssued(null)} />

      <DeliveriesDrawer
        projectId={projectId}
        endpoint={drawerEndpoint}
        onClose={() => setDrawerEndpoint(null)}
      />
    </PanelShell>
  );
}

// ── Local helpers ────────────────────────────────────────────────────────────

function HeaderRow() {
  return (
    <div
      role="row"
      className="grid grid-cols-12 gap-3 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
    >
      <div className="col-span-5">URL</div>
      <div className="col-span-4">Events</div>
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
            Webhooks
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
