/**
 * ReceivedEventsPanel — sits above the TriggerRulesSection table and
 * answers the founder's two questions:
 *
 *   1. Which event names have actually arrived from my backend?
 *   2. Which ones haven't yet — and did I send something that looks
 *      like a typo of a standard name?
 *
 * Composition:
 *   - Standard events: render every entry in STANDARD_EVENT_NAMES, even
 *     when not received, so the founder sees the full contract surface.
 *   - Custom events: rows the customer sent that aren't in the standard
 *     list (their own taxonomy). Folded under "Custom events" below the
 *     standard list, with counts.
 *   - Near-misses: events the levenshtein classifier flagged as ≤ 2 edits
 *     from a standard name. Rendered inline with a "Did you mean: …?"
 *     hint so the founder spots typos.
 *
 * Pure presentational: takes `projectId`, fetches the summary, renders.
 * No mutations.
 */

import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { STANDARD_EVENT_NAMES } from '@ai-revenue-manager/shared';
import { listEventSummary, type EventSummaryRow } from '@/lib/event-summary-client';

interface Props {
  projectId: string;
}

interface MergedStandardRow {
  name: string;
  /** Null when the event has never been received. */
  received: EventSummaryRow | null;
}

function relativeAgo(iso: string): string {
  if (!iso) return '';
  const dt = DateTime.fromISO(iso, { zone: 'utc' });
  if (!dt.isValid) return '';
  const diffMin = Math.round(DateTime.utc().diff(dt, 'minutes').minutes);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return `${Math.round(diffH / 24)}d ago`;
}

export function ReceivedEventsPanel({ projectId }: Props) {
  const [summary, setSummary] = useState<EventSummaryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    listEventSummary(projectId)
      .then((rows) => {
        if (!cancelled) setSummary(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load events');
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Loading skeleton — keep the layout stable so the rules table below
  // doesn't jump when the data lands.
  if (summary === null && error === null) {
    return (
      <div
        data-testid="received-events-panel"
        className="mb-6 rounded-card border-[1.5px] border-charcoal/30 bg-paper p-5"
      >
        <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-charcoal-soft">
          Loading events…
        </div>
      </div>
    );
  }

  if (error !== null) {
    return (
      <div
        data-testid="received-events-panel"
        role="alert"
        className="mb-6 rounded-card border-[1.5px] border-rust/40 bg-rust/[0.04] p-5 text-[13px] text-charcoal"
      >
        Could not load received events: {error}
      </div>
    );
  }

  const rows = summary ?? [];
  const byName = new Map(rows.map((r) => [r.name, r]));

  const standardRows: MergedStandardRow[] = STANDARD_EVENT_NAMES.map((name) => ({
    name,
    received: byName.get(name) ?? null,
  }));

  // Anything not in the standard list. Sort by count DESC then name ASC.
  // We deliberately keep near-miss rows in the custom list (they ARE
  // unknown event names from the customer's perspective) but tag them
  // visually so the founder spots the typo.
  const customRows = rows
    .filter((r) => r.matchStatus !== 'standard')
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const receivedCount = standardRows.filter((r) => r.received !== null).length;

  return (
    <div
      data-testid="received-events-panel"
      className="mb-6 rounded-card border-[1.5px] border-charcoal/30 bg-paper p-5"
    >
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-charcoal-soft">
            Received events
          </div>
          <p className="text-[12px] text-charcoal-soft mt-1">
            {receivedCount} of {STANDARD_EVENT_NAMES.length} standard event names have arrived for
            this project.
          </p>
        </div>
      </div>

      {/* Standard events table — always render all 10 so the founder
          sees the full contract surface (not just what's already in). */}
      <ul aria-label="Standard events" className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
        {standardRows.map((row) => {
          const received = row.received !== null;
          return (
            <li
              key={row.name}
              data-testid={`received-event-${row.name}`}
              data-received={received}
              className="flex items-center gap-3 py-1 text-[13px]"
            >
              <span
                aria-hidden="true"
                className={`flex-none grid place-items-center w-4 h-4 rounded-full text-[10px] font-mono font-bold ${
                  received
                    ? 'bg-teal-deep text-cream'
                    : 'border-[1.5px] border-charcoal-soft/40 text-charcoal-soft'
                }`}
              >
                {received ? '✓' : '·'}
              </span>
              <span className={`font-mono ${received ? 'text-charcoal' : 'text-charcoal-soft'}`}>
                {row.name}
              </span>
              {received && row.received !== null && (
                <span className="ml-auto font-mono text-[11px] text-charcoal-soft">
                  ×{row.received.count} · {relativeAgo(row.received.lastSeenAt)}
                </span>
              )}
              {!received && (
                <span className="ml-auto font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
                  not received yet
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {/* Custom + near-miss events, if any. Empty state when the
          customer hasn't sent anything off the standard list. */}
      {customRows.length > 0 && (
        <>
          <div className="mt-5 mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-charcoal-soft">
            Other events received
          </div>
          <ul aria-label="Custom and unmapped events" className="space-y-1">
            {customRows.map((row) => (
              <li
                key={row.name}
                data-testid={`received-event-${row.name}`}
                data-status={row.matchStatus}
                className="flex items-center gap-3 py-1 text-[13px]"
              >
                <span
                  aria-hidden="true"
                  className={`flex-none grid place-items-center w-4 h-4 rounded-full text-[10px] font-mono font-bold ${
                    row.matchStatus === 'near-miss'
                      ? 'bg-mustard text-charcoal'
                      : 'bg-charcoal text-cream'
                  }`}
                >
                  {row.matchStatus === 'near-miss' ? '!' : '·'}
                </span>
                <span className="font-mono text-charcoal">{row.name}</span>
                {row.matchStatus === 'near-miss' && row.nearMissTo && (
                  <span className="font-mono text-[11px] text-mustard">
                    did you mean <span className="font-bold">{row.nearMissTo}</span>?
                  </span>
                )}
                <span className="ml-auto font-mono text-[11px] text-charcoal-soft">
                  ×{row.count} · {relativeAgo(row.lastSeenAt)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
