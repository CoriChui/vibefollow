/**
 * QueuePreview — read-only strip of the top 3 drafts for the mission-control
 * dashboard. Renders a subject + recipient + status pill per row using the
 * same design tokens as the full queue, but without action affordances or
 * preview dialogs. A "See all N drafts →" link routes the founder to the
 * full queue. Empty state shown when total === 0.
 *
 * DraftCard from queue.tsx was NOT reused here because it requires projectId,
 * fires approve/skip/edit/postpone mutations, renders body-text snippets, and
 * opens a preview dialog — all of which are inappropriate for a compact
 * read-only summary strip.
 */

import { Link } from 'react-router';
import type { Draft } from '@/lib/drafts-client';
import { Pill } from '@/components/ui/badge';

// ─── Status helpers (mirrors queue.tsx statusLabel / statusPillVariant) ───────

type PillVariant = 'pending' | 'approved' | 'sent' | 'skipped';

function statusPillVariant(status: Draft['status']): PillVariant {
  switch (status) {
    case 'pending':
    case 'postponed':
    case 'escalated':
      return 'pending';
    case 'approved':
    case 'edited':
      return 'approved';
    case 'auto_sent':
      return 'sent';
    case 'skipped':
    case 'expired':
      return 'skipped';
  }
}

function statusLabel(status: Draft['status']): string {
  switch (status) {
    case 'auto_sent':
      return 'Auto-sent';
    default:
      return status.charAt(0).toUpperCase() + status.slice(1);
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

interface Props {
  drafts: Draft[];
  total: number;
}

export function QueuePreview({ drafts, total }: Props) {
  const preview = drafts.slice(0, 3);

  return (
    <section aria-label="Queue preview">
      {/* Header row */}
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-charcoal-soft">
          Your queue
        </h2>
        {total > 0 && (
          <Link
            to="/projects/queue"
            className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal hover:text-rust transition-colors"
          >
            See all {total} drafts →
          </Link>
        )}
      </div>

      {total === 0 ? (
        /* Empty state */
        <div
          data-testid="queue-preview-empty"
          className="border-[1.5px] border-dashed border-line rounded-card px-5 py-6 text-center"
        >
          <p className="font-serif text-[14px] text-charcoal-soft">
            No drafts yet — they'll appear here as your AI writes them.
          </p>
        </div>
      ) : (
        /* Draft rows */
        <div className="border-[1.5px] border-line rounded-card bg-paper overflow-hidden">
          {preview.map((draft) => (
            <div
              key={draft.id}
              data-testid={`queue-preview-row-${draft.id}`}
              className="border-b-[1.5px] border-line last:border-b-0 px-4 py-3 flex items-start justify-between gap-3 hover:bg-cream transition-colors"
            >
              <div className="flex-1 min-w-0">
                <p className="font-serif text-[14px] font-medium text-charcoal leading-snug truncate">
                  {draft.subject}
                </p>
                {draft.trackedUserEmail && (
                  <p
                    className="font-mono text-[11px] text-charcoal-soft truncate mt-0.5"
                    data-testid={`queue-preview-recipient-${draft.id}`}
                  >
                    → {draft.trackedUserEmail}
                  </p>
                )}
              </div>
              <Pill variant={statusPillVariant(draft.status)} className="shrink-0 mt-0.5">
                {statusLabel(draft.status)}
              </Pill>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
