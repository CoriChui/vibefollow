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
  sendCohortNow,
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
  const [busy, setBusy] = useState<null | 'approve' | 'skip' | 'postpone' | 'edit' | 'send_now'>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const [postponeHours, setPostponeHours] = useState<1 | 2 | 3 | 4 | 8 | 24>(1);
  // "Send now" bypasses autopilot's deadline — gate behind an explicit
  // confirmation dialog so a stray click can't blast a cluster early.
  const [sendNowOpen, setSendNowOpen] = useState(false);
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

  async function handleSendNow(): Promise<void> {
    setBusy('send_now');
    setError(null);
    try {
      await sendCohortNow(projectId, cohortDraftId);
      setSendNowOpen(false);
      onBulkChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send now failed');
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
      {/* One continuous mustard rail wraps the cluster header AND the expanded
          recipients so the visual hierarchy is uninterrupted. No tinted
          backgrounds — we rely on the rail + typography + density instead of
          color blocks, which was reading as noisy on top of the queue's own
          cream background. */}
      <div className="border-l-[3px] border-mustard">
        {/* Header — single row of compact meta + subject + tight stats line. */}
        <div className="px-5 py-3.5">
          {/* Meta line: CLUSTER · trigger · count                            chevron toggle */}
          <div className="flex items-center justify-between gap-3 mb-1.5">
            <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft min-w-0">
              <span className="text-rust font-semibold tracking-[0.16em]">Cluster</span>
              <span aria-hidden="true">·</span>
              <span className="text-charcoal">{triggerRule}</span>
              <span aria-hidden="true">·</span>
              <span>
                {recipientCount} recipient{recipientCount === 1 ? '' : 's'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setExpanded((x) => !x)}
              className="shrink-0 inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors"
              aria-expanded={expanded}
              aria-controls={`cohort-recipients-${cohortDraftId}`}
            >
              <span aria-hidden="true" className="text-[9px] leading-none">
                {expanded ? '▾' : '▸'}
              </span>
              {expanded ? 'Hide' : `Show ${recipientCount}`}
            </button>
          </div>

          {/* Subject — strip the recipient-name prefix ("Tessa, ") so the
              shared subject reads cleanly. */}
          <p className="font-serif text-[15px] font-medium text-charcoal leading-snug truncate">
            {exemplar.subject.replace(/^[A-Za-z0-9_.+-]+, /, '')}
          </p>

          {/* Body preview — one line of the shared cohort body (opener
              stripped). */}
          <p className="text-[13px] text-charcoal-soft mt-0.5 line-clamp-1">{bodyPreview}</p>

          {/* Stats — one tight mono line. earliest-send pushed to the right. */}
          <div className="flex items-center justify-between gap-3 mt-2.5 text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                <strong className="font-semibold text-charcoal">{pendingCount}</strong> pending
              </span>
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
              <span>
                <strong className="font-semibold text-charcoal">{sentCount}</strong> sent
              </span>
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
              <span>
                <strong className="font-semibold text-charcoal">{skippedCount}</strong> skipped
              </span>
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
              {stats === null ? (
                <Skeleton className="h-[12px] w-[60px] inline-block align-middle" />
              ) : (
                <span>
                  <strong className="font-semibold text-charcoal">{stats.replies}</strong> replies
                </span>
              )}
            </div>
            {earliestDeadline && (
              <span className="shrink-0 normal-case tracking-normal text-[11px] font-mono text-charcoal-soft">
                earliest: {earliestDeadline.toRelative() ?? earliestDeadline.toISO()}
              </span>
            )}
          </div>

          {error && (
            <p className="text-xs text-rust mt-2" role="alert">
              {error}
            </p>
          )}

          {/* Bulk actions — compact, less chrome (sm size, single primary). */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <Button
              type="button"
              variant="default"
              size="sm"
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
              size="sm"
              onClick={() => setEditOpen(true)}
              disabled={busy !== null || pendingCount === 0}
              aria-label="Edit cluster body"
            >
              Edit
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPostponeOpen(true)}
              disabled={busy !== null || pendingCount === 0}
              aria-label="Postpone cluster"
            >
              Postpone
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void run('skip');
              }}
              disabled={busy !== null || pendingCount === 0}
              aria-label="Skip cluster"
            >
              {busy === 'skip' ? 'Skipping…' : 'Skip all'}
            </Button>
            {/* "Send now" sits to the right with a separator — it's a stronger,
                less-reversible action than the others (bypasses the deadline
                and goes straight to Postmark), so we give it spatial distance
                + a confirmation dialog instead of placing it next to Approve. */}
            <span aria-hidden="true" className="text-charcoal-soft/40 mx-1">
              ·
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSendNowOpen(true)}
              disabled={busy !== null || pendingCount === 0}
              aria-label="Send cluster now"
            >
              Send now
            </Button>
          </div>
        </div>

        {/* Expanded per-recipient list — same mustard rail flows through.
            No second eyebrow, no extra bg tint. A thin top divider + slight
            indent are enough to read the rows as children of the cluster. */}
        {expanded && (
          <div id={`cohort-recipients-${cohortDraftId}`} className="border-t border-line/60 pl-3">
            {drafts.map((d) => (
              <div key={d.id}>{renderRecipientRow(d)}</div>
            ))}
          </div>
        )}
      </div>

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

      {/* Send now confirmation dialog. */}
      <Dialog open={sendNowOpen} onOpenChange={setSendNowOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send cluster now?</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-charcoal">
              This will send all {pendingCount} pending recipient
              {pendingCount === 1 ? '' : 's'} immediately, bypassing the autopilot deadline.
            </p>
            <p className="text-xs text-charcoal-soft">
              Quiet-hours + the per-hour throttle still apply — drafts that fall inside the
              project's quiet window will be re-deferred to the next valid send time.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setSendNowOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              type="button"
              onClick={() => {
                void handleSendNow();
              }}
              disabled={busy === 'send_now'}
            >
              {busy === 'send_now' ? 'Sending…' : 'Send now'}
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
