// CohortCard — collapsed-by-default queue card that represents N per-recipient
// drafts sharing a single CohortDraft. The founder reviews the cohort body
// once instead of each derived draft individually, then approves / skips /
// postpones in bulk. Expanding the card reveals the per-recipient draft rows
// for spot-check + per-recipient overrides via the existing per-draft actions.
//
// Why this is its own file:
//   queue.tsx is already large; the cohort card brings ~400 lines of UI +
//   bulk-action state. Co-locating with the per-draft DraftCard inflates the
//   route file past what's comfortable. Both consume the same `Draft` type
//   from `@/lib/drafts-client`.

import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import type { Draft } from '@/lib/drafts-client';
import {
  approveCohort,
  editCohort,
  getCohortStats,
  postponeCohort,
  skipCohort,
  type CohortStats,
} from '@/lib/cohort-actions-client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Pill } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface CohortCardProps {
  projectId: string;
  /** All drafts in this cohort. At least one element; first is treated as the
   *  exemplar for body / subject / cohortDraftId. */
  drafts: Draft[];
  /** Render the per-recipient row when the card is expanded. Wired by the
   *  parent so cohort-grouped DraftCards share the same action handlers as
   *  ungrouped ones. */
  renderRecipientRow: (draft: Draft) => React.ReactNode;
  /** Called after a bulk action so the parent can refetch + re-merge state. */
  onBulkChange?: () => void;
}

const POSTPONE_HOURS: ReadonlyArray<1 | 2 | 3 | 4 | 8 | 24> = [1, 2, 3, 4, 8, 24];

export function CohortCard({
  projectId,
  drafts,
  renderRecipientRow,
  onBulkChange,
}: CohortCardProps) {
  const exemplar = drafts[0];
  const cohortDraftId = exemplar.cohortDraftId ?? '';
  const recipientCount = drafts.length;
  const triggerRule = exemplar.triggerRule;

  // Per-status counts for the header pill row. Derived from the cohort's
  // drafts array (no separate fetch needed) — the source of truth is the
  // queue's listDrafts payload.
  const pendingCount = drafts.filter((d) =>
    ['pending', 'approved', 'edited', 'postponed'].includes(d.status),
  ).length;
  const sentCount = drafts.filter((d) => d.status === 'auto_sent').length;
  const skippedCount = drafts.filter((d) => d.status === 'skipped').length;

  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<null | 'approve' | 'skip' | 'postpone' | 'edit'>(null);
  const [error, setError] = useState<string | null>(null);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const [postponeHours, setPostponeHours] = useState<1 | 2 | 3 | 4 | 8 | 24>(1);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    subjectTemplate: exemplar.subject,
    bodyTextTemplate: exemplar.bodyText,
  });
  // Replies count is the one stat that can't be derived from the drafts
  // payload alone (lives in the Reply table). Fetch lazily — only when the
  // card mounts in the queue. Errors are swallowed; the stat is informational.
  const [stats, setStats] = useState<CohortStats | null>(null);
  useEffect(() => {
    if (!cohortDraftId) return;
    let cancelled = false;
    void getCohortStats(projectId, cohortDraftId)
      .then((s) => {
        if (!cancelled) setStats(s);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId, cohortDraftId]);

  async function run(action: 'approve' | 'skip'): Promise<void> {
    setBusy(action);
    setError(null);
    try {
      if (action === 'approve') await approveCohort(projectId, cohortDraftId);
      else await skipCohort(projectId, cohortDraftId);
      onBulkChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk action failed');
    } finally {
      setBusy(null);
    }
  }

  async function handlePostpone(): Promise<void> {
    setBusy('postpone');
    setError(null);
    try {
      await postponeCohort(projectId, cohortDraftId, postponeHours);
      setPostponeOpen(false);
      onBulkChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Postpone failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleEdit(): Promise<void> {
    setBusy('edit');
    setError(null);
    try {
      await editCohort(projectId, cohortDraftId, {
        subjectTemplate: editForm.subjectTemplate,
        bodyTextTemplate: editForm.bodyTextTemplate,
      });
      setEditOpen(false);
      onBulkChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Edit failed');
    } finally {
      setBusy(null);
    }
  }

  // Body preview — strip the per-recipient opener (first paragraph) so the
  // founder sees the shared cohort body, not a sample recipient's opening
  // line. Cohort body is everything from the second paragraph onwards.
  const bodyPreview = (() => {
    const paragraphs = exemplar.bodyText.split('\n\n');
    const shared = paragraphs.length > 1 ? paragraphs.slice(1).join('\n\n') : exemplar.bodyText;
    return shared.length > 240 ? `${shared.slice(0, 240)}…` : shared;
  })();

  // Earliest deadline across all child drafts — what the founder cares about
  // (when the first one will fire if no action is taken).
  const earliestDeadline = drafts
    .filter((d) => ['pending', 'approved', 'edited', 'postponed'].includes(d.status))
    .map((d) => DateTime.fromISO(d.deadlineAt, { zone: 'UTC' }))
    .sort((a, b) => a.toMillis() - b.toMillis())[0];

  return (
    <div className="border-b-[1.5px] border-line last:border-b-0">
      {/* Header section — visually distinct from per-recipient rows.
          - bg-cream-warm tints the header so it reads as a section heading,
            not just another draft row.
          - A mustard left rail flags "this is a cluster" at a glance and
            visually anchors the expanded recipients below to this header. */}
      <div className="bg-cream-warm border-l-[3px] border-mustard px-5 py-4 space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <Pill variant="approved" className="shrink-0">
                Cluster
              </Pill>
              <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft">
                {triggerRule} · {recipientCount} recipient{recipientCount === 1 ? '' : 's'}
              </span>
            </div>
            <p className="font-serif text-[15px] font-medium text-charcoal leading-snug truncate">
              {exemplar.subject.replace(/^[A-Za-z0-9_.+-]+, /, '')}
            </p>
            <p className="text-[13px] text-charcoal-soft mt-1 line-clamp-2">{bodyPreview}</p>
          </div>
          {/* Expand/collapse — chevron + count reads as an action, not metadata.
              The button has a hover bg + border so it's clearly clickable. */}
          <button
            type="button"
            onClick={() => setExpanded((x) => !x)}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-pill border-[1.5px] border-line bg-paper hover:bg-cream hover:border-charcoal-soft transition-colors text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal"
            aria-expanded={expanded}
            aria-controls={`cohort-recipients-${cohortDraftId}`}
          >
            <span aria-hidden="true" className="text-[10px]">
              {expanded ? '▾' : '▸'}
            </span>
            {expanded ? 'Hide' : `Show ${recipientCount}`}
          </button>
        </div>

        {/* Stats row — recipients / pending / sent / skipped / replies. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft pt-1">
          <span>
            <strong className="font-semibold text-charcoal">{recipientCount}</strong> recipients
          </span>
          <span>
            <strong className="font-semibold text-charcoal">{pendingCount}</strong> pending
          </span>
          <span>
            <strong className="font-semibold text-charcoal">{sentCount}</strong> sent
          </span>
          <span>
            <strong className="font-semibold text-charcoal">{skippedCount}</strong> skipped
          </span>
          {stats === null ? (
            <Skeleton className="h-[14px] w-[60px] inline-block align-middle" />
          ) : (
            <span>
              <strong className="font-semibold text-charcoal">{stats.replies}</strong> replies
            </span>
          )}
          {earliestDeadline && (
            <span className="ml-auto">
              Earliest send: {earliestDeadline.toRelative() ?? earliestDeadline.toISO()}
            </span>
          )}
        </div>

        {error && (
          <p className="text-xs text-rust pt-1" role="alert">
            {error}
          </p>
        )}

        {/* Bulk actions row. */}
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button
            type="button"
            variant="default"
            onClick={() => {
              void run('approve');
            }}
            disabled={busy !== null || pendingCount === 0}
            aria-label="Approve cluster"
          >
            {busy === 'approve' ? 'Approving…' : `Approve cluster`}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditOpen(true)}
            disabled={busy !== null || pendingCount === 0}
            aria-label="Edit cluster body"
          >
            Edit cluster
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setPostponeOpen(true)}
            disabled={busy !== null || pendingCount === 0}
            aria-label="Postpone cluster"
          >
            Postpone
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void run('skip');
            }}
            disabled={busy !== null || pendingCount === 0}
            aria-label="Skip cluster"
          >
            {busy === 'skip' ? 'Skipping…' : 'Skip all'}
          </Button>
        </div>
      </div>

      {/* Expanded per-recipient list — nests under the cluster header.
          - bg-cream tints the whole zone darker than bg-paper so the
            recipients clearly belong to the cluster above, not to the next
            top-level row in the queue.
          - A "RECIPIENTS · N" eyebrow flags the section as a child group.
          - A subtle left rail (border-l on the inner zone) extends the
            cluster's mustard rail down through the expansion. */}
      {expanded && (
        <div
          id={`cohort-recipients-${cohortDraftId}`}
          className="border-t-[1.5px] border-line bg-cream"
        >
          <div className="px-5 pt-3 pb-1 text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
            Recipients · {recipientCount}
          </div>
          <div className="ml-5 border-l-[1.5px] border-line">
            {/* Each rendered DraftCard already includes its own bottom border;
                wrapping in <div key=...> would prevent `:last-child` from
                matching, so render the cards directly (React.Fragment) and
                rely on each card's own `last:border-b-0`. */}
            {drafts.map((d) => (
              <div key={d.id}>{renderRecipientRow(d)}</div>
            ))}
          </div>
        </div>
      )}

      {/* Postpone dialog. */}
      <Dialog open={postponeOpen} onOpenChange={setPostponeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Postpone cluster</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-charcoal-soft">
              Bump the deadline for all {pendingCount} pending recipients in this cluster.
            </p>
            <div>
              <Label htmlFor="cohort-postpone-hours">Hours</Label>
              <Select
                value={String(postponeHours)}
                onValueChange={(v) => setPostponeHours(Number(v) as 1 | 2 | 3 | 4 | 8 | 24)}
              >
                <SelectTrigger id="cohort-postpone-hours">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {POSTPONE_HOURS.map((h) => (
                    <SelectItem key={h} value={String(h)}>
                      {h}h
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setPostponeOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              type="button"
              onClick={() => {
                void handlePostpone();
              }}
              disabled={busy === 'postpone'}
            >
              {busy === 'postpone' ? 'Postponing…' : 'Postpone'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit cohort dialog. */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit cluster body</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-xs text-charcoal-soft">
              Edits apply to all {pendingCount} pending recipients. Merge tags like{' '}
              <span className="font-mono">{'{{first_name}}'}</span>,{' '}
              <span className="font-mono">{'{{project_name}}'}</span>, and{' '}
              <span className="font-mono">{'{{opener}}'}</span> are re-substituted per recipient.
            </p>
            <div>
              <Label htmlFor="cohort-subject">Subject template</Label>
              <Input
                id="cohort-subject"
                value={editForm.subjectTemplate}
                onChange={(e) => setEditForm((f) => ({ ...f, subjectTemplate: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="cohort-body">Body (plain text)</Label>
              <Textarea
                id="cohort-body"
                rows={10}
                value={editForm.bodyTextTemplate}
                onChange={(e) => setEditForm((f) => ({ ...f, bodyTextTemplate: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              type="button"
              onClick={() => {
                void handleEdit();
              }}
              disabled={busy === 'edit'}
            >
              {busy === 'edit' ? 'Saving…' : 'Save & re-render'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
