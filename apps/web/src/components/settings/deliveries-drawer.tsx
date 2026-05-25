/**
 * Right-anchored side panel listing the last 50 deliveries for a single
 * webhook endpoint. Mounts as a Radix `<Sheet>` and polls the backend every
 * 30 seconds while open — matches the polling cadence used by the onboarding
 * Step 6 DNS-poll loop.
 *
 * Polling stops cleanly on close (the effect's cleanup clears the interval).
 * When `endpoint` is null we render nothing — the panel is fully controlled
 * by the parent.
 *
 * `failed` deliveries get a "Redeliver" button that POSTs to the redeliver
 * endpoint and optimistically flips the row to `pending`. Rollback on error
 * is best-effort: a hard failure surfaces inline beneath the row.
 */
import { useCallback, useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetTitle,
  SheetClose,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Pill } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsBelow } from '@/lib/viewport';
import {
  listWebhookDeliveries,
  redeliverWebhook,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  type WebhookEndpointListItem,
} from '@/lib/webhooks-client';

const POLL_INTERVAL_MS = 30_000;
const PAGE_LIMIT = 50;
const RESPONSE_BODY_PREVIEW_CHARS = 300;

interface DeliveriesDrawerProps {
  projectId: string;
  endpoint: WebhookEndpointListItem | null;
  onClose: () => void;
}

function statusVariant(status: WebhookDeliveryStatus): 'pending' | 'approved' | 'sent' | 'skipped' {
  switch (status) {
    case 'delivered':
      return 'approved';
    case 'failed':
      return 'skipped';
    case 'in_flight':
      return 'sent';
    case 'pending':
    default:
      return 'pending';
  }
}

function relativeTime(iso: string | null): string {
  if (!iso) return 'never';
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid) return iso;
  return dt.toRelative() ?? iso;
}

/**
 * Picks the most recent attempt timestamp for display purposes. `deliveredAt`
 * wins if it exists (the delivery is settled), then `nextRetryAt` for failed
 * rows being retried, then `updatedAt` as a reasonable fallback.
 */
function lastAttemptIso(d: WebhookDelivery): string {
  return d.deliveredAt ?? d.nextRetryAt ?? d.updatedAt;
}

export function DeliveriesDrawer({ projectId, endpoint, onClose }: DeliveriesDrawerProps) {
  const isMobile = useIsBelow('md');
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Per-row redeliver state: track which delivery IDs are currently in-flight
  // so we can disable their button + show inline progress. A Map keyed by id
  // avoids prop-drilling state into the row component.
  const [redeliverErrors, setRedeliverErrors] = useState<Record<string, string>>({});

  const open = endpoint !== null;

  const loadDeliveries = useCallback(async () => {
    if (!endpoint) return;
    try {
      const res = await listWebhookDeliveries(projectId, endpoint.id, { limit: PAGE_LIMIT });
      setDeliveries(res.deliveries);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load deliveries');
    }
  }, [projectId, endpoint]);

  // Initial load when the drawer opens; reset state on close so the next
  // open starts fresh.
  useEffect(() => {
    if (!endpoint) {
      setDeliveries([]);
      setError(null);
      setLoading(false);
      setRedeliverErrors({});
      return;
    }
    let cancelled = false;
    setLoading(true);
    void loadDeliveries().finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [endpoint, loadDeliveries]);

  // Auto-refresh every 30s while the drawer is open. Cleanup clears the
  // interval to avoid leaks when the drawer closes or the endpoint changes.
  useEffect(() => {
    if (!endpoint) return;
    const tick = setInterval(() => {
      void loadDeliveries();
    }, POLL_INTERVAL_MS);
    return () => {
      clearInterval(tick);
    };
  }, [endpoint, loadDeliveries]);

  async function handleRedeliver(delivery: WebhookDelivery) {
    if (!endpoint) return;
    const prev = deliveries;
    // Optimistic: flip to `pending`, reset attempts/response so the row
    // immediately reflects the requeue.
    setDeliveries((rows) =>
      rows.map((r) =>
        r.id === delivery.id
          ? { ...r, status: 'pending' as const, responseStatus: null, responseBody: null }
          : r,
      ),
    );
    setRedeliverErrors((m) => {
      const out = { ...m };
      delete out[delivery.id];
      return out;
    });
    try {
      await redeliverWebhook(projectId, endpoint.id, delivery.id);
      // Re-pull the canonical state on next tick — the worker may already
      // have moved the row to in_flight by the time the user blinks.
      void loadDeliveries();
    } catch (err) {
      setDeliveries(prev);
      setRedeliverErrors((m) => ({
        ...m,
        [delivery.id]: err instanceof Error ? err.message : 'Failed to redeliver',
      }));
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent side={isMobile ? 'bottom' : 'right'} snapPoints={isMobile ? [1] : undefined}>
        <SheetHeader>
          <div className="min-w-0">
            <SheetTitle className="truncate">Webhook deliveries</SheetTitle>
            {endpoint && (
              <p
                className="text-[11px] font-mono text-charcoal-soft truncate mt-0.5"
                title={endpoint.url}
              >
                {endpoint.url}
              </p>
            )}
          </div>
          <SheetClose
            className="rounded-full h-6 w-6 grid place-items-center text-charcoal-soft hover:text-charcoal hover:bg-cream-warm transition-colors shrink-0"
            aria-label="Close deliveries panel"
          >
            ✕
          </SheetClose>
        </SheetHeader>

        <SheetBody className="px-5 py-5">
          {loading && deliveries.length === 0 && (
            <ul className="space-y-3" aria-busy="true" aria-label="Loading deliveries">
              {/* Structured row skeleton matching DeliveryRow's actual
                  layout (p-3.5 space-y-2 + pills row + attempts row +
                  response body block) instead of the prior flat 64px
                  box, which under-shot the real ~120px row height and
                  jumped on data land. */}
              {Array.from({ length: 3 }).map((_, i) => (
                <li
                  key={i}
                  className="rounded-card border-[1.5px] border-line bg-paper p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-[22px] w-24 rounded-pill" />
                      <Skeleton className="h-[22px] w-20 rounded-pill" />
                    </div>
                    <Skeleton className="h-[14px] w-12" />
                  </div>
                  <Skeleton className="h-[14px] w-1/3" />
                  <Skeleton className="h-[60px] w-full rounded-card" />
                </li>
              ))}
            </ul>
          )}

          {!loading && error && deliveries.length === 0 && (
            <div
              className="rounded-card border-[1.5px] border-rust/40 bg-rust/5 p-4 space-y-3"
              role="alert"
            >
              <p className="text-[13px] font-medium text-charcoal">
                Couldn&apos;t load deliveries.
              </p>
              <p className="text-[12px] font-mono text-charcoal-soft">{error}</p>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  void loadDeliveries();
                }}
                aria-label="Retry loading deliveries"
              >
                Retry
              </Button>
            </div>
          )}

          {!loading && !error && deliveries.length === 0 && (
            <div className="rounded-card border-[1.5px] border-dashed border-line bg-cream-warm/40 px-6 py-8 text-center">
              <p className="text-[14px] text-charcoal">No deliveries yet.</p>
              <p className="text-[12px] text-charcoal-soft mt-1">
                They&apos;ll appear here when a matching event fires.
              </p>
            </div>
          )}

          {deliveries.length > 0 && (
            <ul className="space-y-3" aria-label="Webhook deliveries">
              {deliveries.map((d) => (
                <DeliveryRow
                  key={d.id}
                  delivery={d}
                  onRedeliver={() => {
                    void handleRedeliver(d);
                  }}
                  redeliverError={redeliverErrors[d.id]}
                />
              ))}
            </ul>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

// ── Row ──────────────────────────────────────────────────────────────────────

interface DeliveryRowProps {
  delivery: WebhookDelivery;
  onRedeliver: () => void;
  redeliverError: string | undefined;
}

function DeliveryRow({ delivery, onRedeliver, redeliverError }: DeliveryRowProps) {
  const [expanded, setExpanded] = useState(false);
  const body = delivery.responseBody ?? '';
  const truncated = body.length > RESPONSE_BODY_PREVIEW_CHARS;
  const preview = truncated && !expanded ? `${body.slice(0, RESPONSE_BODY_PREVIEW_CHARS)}…` : body;

  return (
    <li
      className="rounded-card border-[1.5px] border-line bg-paper p-3.5 space-y-2"
      data-status={delivery.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Pill variant="sent" className="text-[10px] font-mono normal-case tracking-normal">
            {delivery.eventType}
          </Pill>
          <Pill variant={statusVariant(delivery.status)} className="text-[10px]">
            {delivery.status.replace('_', ' ')}
          </Pill>
          {delivery.responseStatus != null && (
            <span className="text-[11px] font-mono text-charcoal-soft">
              HTTP {delivery.responseStatus}
            </span>
          )}
        </div>
        <span className="text-[11px] font-mono text-charcoal-soft shrink-0">
          {relativeTime(lastAttemptIso(delivery))}
        </span>
      </div>

      <div className="flex items-center gap-3 text-[11px] font-mono text-charcoal-soft">
        <span>
          Attempts <strong className="text-charcoal">{delivery.attempts}</strong>
        </span>
        {delivery.nextRetryAt && (
          <span>
            Next retry{' '}
            <strong className="text-charcoal">{relativeTime(delivery.nextRetryAt)}</strong>
          </span>
        )}
      </div>

      {body && (
        <div>
          <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-charcoal-soft mb-1">
            Response body
          </p>
          <pre
            className="font-mono text-[11px] bg-cream-warm border-[1.5px] border-line rounded-card px-2.5 py-2 whitespace-pre-wrap break-all leading-[1.5] max-h-48 overflow-y-auto"
            aria-label="Response body excerpt"
          >
            {preview}
          </pre>
          {truncated && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1 text-[11px] font-mono text-teal-deep hover:opacity-70"
              aria-label={expanded ? 'Collapse response body' : 'Expand response body'}
            >
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
      )}

      {delivery.status === 'failed' && (
        <div className="pt-1 flex flex-wrap items-center gap-3 border-t-[1.5px] border-line">
          <Button
            type="button"
            variant="secondary"
            size="touch"
            onClick={onRedeliver}
            aria-label={`Redeliver ${delivery.eventType}`}
          >
            Redeliver
          </Button>
          {redeliverError && (
            <p className="text-[11px] text-rust" role="alert">
              {redeliverError}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
