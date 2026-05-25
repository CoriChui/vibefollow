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
import { approveDraft, skipDraft } from '@/lib/drafts-client';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { Countdown } from '@/routes/projects/queue';

interface CohortCardProps {
  projectId: string;
  /** All drafts in this cohort. At least one element; first is treated as the
   *  exemplar for body / subject / cohortDraftId. */
  drafts: Draft[];
  /** DKIM-verified flag, threaded through to each compact recipient row's
   *  countdown so it renders the right past-deadline label ("Sending soon"
   *  vs "Awaiting domain verification"). */
  domainVerified?: boolean | null;
  /** Called after any per-draft or per-cluster mutation so the parent can
   *  refetch + re-merge state. */
  onBulkChange?: () => void;
}

/** Local status → Pill variant mapping. Matches queue.tsx's
 *  statusPillVariant — duplicated to keep cohort-card self-contained. */
function pillVariantFor(status: Draft['status']): 'pending' | 'approved' | 'sent' | 'skipped' {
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

function statusLabelFor(status: Draft['status']): string {
  return status === 'auto_sent' ? 'Sent' : status.charAt(0).toUpperCase() + status.slice(1);
}

/** Maps SendOrchestrator's persisted rejection code to a short user-visible
 *  label. Keep these phrasings terse — they render inside a 148-px column on
 *  the compact recipient row. */
function failureLabelFor(code: string): string {
  switch (code) {
    case 'inactive_recipient':
      return 'recipient inactive';
    case 'provider_auth':
      return 'provider auth failed';
    case 'provider_rejected':
      return 'rejected by provider';
    default:
      return 'send failed';
  }
}

/** Extract the recipient's first name from the rendered subject. Cohort
 *  templates start with `{{first_name}}, ` so the part before the comma is
 *  the per-recipient name after substitution. Fallback: a portion of the
 *  draft id if no prefix is detectable. */
function recipientNameFromDraft(draft: Draft): string {
  const match = draft.subject.match(/^([A-Za-z0-9_.+\- ]+?),\s/);
  if (match) return match[1].trim();
  return draft.id.slice(0, 8);
}

const POSTPONE_HOURS: ReadonlyArray<1 | 2 | 3 | 4 | 8 | 24> = [1, 2, 3, 4, 8, 24];

export function CohortCard({ projectId, drafts, domainVerified, onBulkChange }: CohortCardProps) {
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

          {/* Stats — one tight mono line. Only non-zero counts render so a
              fresh approved cluster reads as "4 pending" instead of being
              drowned in zero-value chatter ("0 sent · 0 skipped · 0 replies").
              Pending always renders even when 0 — it's the load-bearing stat. */}
          <div className="flex items-center justify-between gap-3 mt-2.5 text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                <strong className="font-semibold text-charcoal">{pendingCount}</strong> pending
              </span>
              {sentCount > 0 && (
                <>
                  <span aria-hidden="true" className="opacity-40">
                    ·
                  </span>
                  <span>
                    <strong className="font-semibold text-charcoal">{sentCount}</strong> sent
                  </span>
                </>
              )}
              {skippedCount > 0 && (
                <>
                  <span aria-hidden="true" className="opacity-40">
                    ·
                  </span>
                  <span>
                    <strong className="font-semibold text-charcoal">{skippedCount}</strong> skipped
                  </span>
                </>
              )}
              {stats === null && (
                <>
                  <span aria-hidden="true" className="opacity-40">
                    ·
                  </span>
                  {/* Height tracks the parent's font-size (text-[11px])
                      so the skeleton sits on the same baseline as the
                      sibling "N sent" / "N skipped" spans. h-[12px]
                      used to under-shoot by ~4px and produced vertical
                      jitter when stats landed. */}
                  <Skeleton className="h-[1em] w-[60px] inline-block align-middle" />
                </>
              )}
              {stats !== null && stats.replies > 0 && (
                <>
                  <span aria-hidden="true" className="opacity-40">
                    ·
                  </span>
                  <span>
                    <strong className="font-semibold text-charcoal">{stats.replies}</strong> replies
                  </span>
                </>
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

          {/* Bulk actions — one primary, everything else in an overflow menu.
              Reasoning: Approve is the default path 95% of the time; Edit /
              Postpone / Skip all / Send now are situational. Stacking five
              equal-weight buttons flattens the hierarchy. */}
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
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null || pendingCount === 0}
                  aria-label="More cluster actions"
                >
                  More ▾
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => setEditOpen(true)}>Edit cluster</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setPostponeOpen(true)}>
                  Postpone cluster
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    void run('skip');
                  }}
                >
                  {busy === 'skip' ? 'Skipping…' : 'Skip all'}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setSendNowOpen(true)}>Send now</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Expanded per-recipient list — compact rows.
            The shared body is already visible in the cluster header above,
            so per-recipient rows skip the body and show only the per-
            recipient signal: name, status, countdown, and a small actions
            menu. One row per line, ~32px each — a 4-recipient expansion is
            ~128px instead of ~320px of duplicated content. */}
        {expanded && (
          <div id={`cohort-recipients-${cohortDraftId}`} className="border-t border-line/60">
            {drafts.map((d) => (
              <CompactRecipientRow
                key={d.id}
                draft={d}
                domainVerified={domainVerified ?? null}
                onChanged={onBulkChange}
              />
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

/**
 * CompactRecipientRow — single-line per-recipient row used inside an expanded
 * cluster card. Shows just the per-recipient signal: name, status pill, live
 * countdown, and a small actions menu (Approve / Skip — Edit + Postpone stay
 * at the cluster level since their dialogs apply to the shared body).
 *
 * The shared body + subject are already in the cluster header above; this
 * row deliberately omits them to keep the expanded list scannable.
 */
function CompactRecipientRow({
  draft,
  domainVerified,
  onChanged,
}: {
  draft: Draft;
  domainVerified: boolean | null;
  onChanged?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = recipientNameFromDraft(draft);
  const mutable = ['pending', 'approved', 'edited', 'postponed'].includes(draft.status);

  async function run(action: 'approve' | 'skip'): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      if (action === 'approve') await approveDraft(draft.id);
      else await skipDraft(draft.id);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  // Two mutually-exclusive hints can render under the countdown:
  //   1. Provider rejection (from Draft.lastSendFailureCode). Takes priority
  //      because the cron will keep retrying and hitting the same failure —
  //      the countdown is misleading in this case.
  //   2. Quiet-hours deferral (from Draft.trackedUserTimezone). The cron
  //      bumps deadline_at when the candidate fire-time lands inside the
  //      user's local 22:00-08:00 window.
  const tz = draft.trackedUserTimezone ?? null;
  const failureCode = mutable ? (draft.lastSendFailureCode ?? null) : null;
  const quietHint = (() => {
    if (failureCode) return null;
    if (!tz) return null;
    if (!mutable) return null;
    try {
      const localHour = DateTime.now().setZone(tz).hour;
      const inQuiet = localHour >= 22 || localHour < 8;
      return inQuiet ? `quiet hours · ${tz}` : null;
    } catch {
      return null;
    }
  })();

  return (
    // Grid keeps every column at a fixed width across rows so the Status pill
    // and Countdown align vertically regardless of content variance ("Sending
    // soon" vs a live countdown vs a countdown + quiet-hours hint). Flex with
    // shrink-0 wasn't enough — each row's right-column width grew to fit its
    // own content and the pill drifted left/right between rows.
    <div className="grid grid-cols-[1fr_88px_148px_28px] items-center gap-3 px-5 py-2.5 border-b border-line/40 last:border-b-0 hover:bg-cream/40 transition-colors">
      <span className="font-medium text-charcoal text-[13px] truncate min-w-0">{name}</span>
      <div className="flex justify-start">
        <Pill variant={pillVariantFor(draft.status)} className="shrink-0">
          {statusLabelFor(draft.status)}
        </Pill>
      </div>
      <div className="flex flex-col items-end gap-0.5 text-right min-w-0">
        {failureCode ? (
          // Replaces the countdown — a draft that keeps getting rejected
          // doesn't have a meaningful time-to-send. Rust colour matches
          // other error surfaces in the queue.
          <span
            className="font-mono text-rust text-[12px] font-medium truncate w-full"
            title={`Last attempt was rejected by the email provider (${draft.lastSendFailureCode}). The cron will retry until you skip, edit, or the underlying issue resolves.`}
          >
            {failureLabelFor(failureCode)}
          </span>
        ) : (
          <Countdown draft={draft} domainVerified={domainVerified} />
        )}
        {quietHint && (
          <span
            className="text-[10px] font-mono text-charcoal-soft truncate w-full"
            title="Deadline-cron defers sends inside the recipient's 22:00–08:00 local window."
          >
            {quietHint}
          </span>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center justify-center h-6 w-6 rounded-full border border-line hover:border-charcoal-soft transition-colors text-charcoal-soft hover:text-charcoal disabled:opacity-40"
            disabled={busy || !mutable}
            aria-label={`Actions for ${name}`}
          >
            <span aria-hidden="true" className="text-[11px] leading-none">
              ⋯
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={draft.status === 'approved'}
            onSelect={() => {
              void run('approve');
            }}
          >
            Approve
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              void run('skip');
            }}
          >
            Skip
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        // Error spans the full row width below the columns so it doesn't
        // collide with the grid layout. `col-span-full` would do it but
        // we render it as a sibling element via absolute positioning to
        // avoid stretching the row height in the common (no-error) case.
        <span className="col-[1/-1] text-xs text-rust mt-1" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
