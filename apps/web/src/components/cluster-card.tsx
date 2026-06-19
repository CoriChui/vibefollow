// ClusterCard — collapsed-by-default queue card for IMPLICIT clusters.
//
// Distinct from CohortCard: that one represents an explicit cohort_drafts
// row (a founder-initiated voice campaign or similar) and calls dedicated
// bulk endpoints. This one groups drafts the trigger engine generated
// independently but that the founder can reasonably act on as a group —
// e.g. "all 43 onboarding_stall drafts flagged topic_not_in_kb".
//
// Bulk actions have two paths. When a `bulkSelector` is supplied (the common
// non-escalated tabs), they call the cohort-wide cluster endpoints
// (approveDraftCluster / skipDraftCluster / postponeDraftCluster) once each —
// acting on EVERY draft matching (triggerRule, status) server-side, not just
// the loaded page. When no selector is supplied (the escalated tab, whose
// cluster key carries a normalized reason with no clean server selector), they
// fall back to looping the per-draft endpoints (approveDraft / skipDraft /
// postponeDraft) over the loaded `drafts`. Approve/skip are pure status flips
// either way; all send-time gates stay on the deadline cron.
//
// Confirmation modals are mandatory for irreversible actions (approve all,
// skip all) so a stray click can't blast 40+ messages or invalidate 40+
// rows in one tap. Postpone gets one too because reshuffling deadlines is
// disruptive even if reversible.

import { useState } from 'react';
import type { Draft } from '@/lib/drafts-client';
import { approveDraft, postponeDraft, skipDraft } from '@/lib/drafts-client';
import {
  approveDraftCluster,
  skipDraftCluster,
  postponeDraftCluster,
  sendNowDraftCluster,
  type ClusterSelector,
} from '@/lib/cluster-actions-client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Pill } from '@/components/ui/badge';
import { DraftCard } from '@/routes/projects/queue';

export interface ClusterCardProps {
  /** Drafts in this implicit cluster. Min 3 (caller filters smaller groups
   *  back to single rows). All share the same `(triggerRule, status)` and
   *  — when the active tab is "Needs review" — the same `escalationReason`. */
  drafts: Draft[];
  /** Active tab name. Drives which bulk actions are rendered + which key
   *  attributes show in the cluster summary. */
  tab: ClusterTab;
  /** Project id threaded into nested DraftCards so per-row mutations target
   *  the correct TanStack Query cache (drafts/{projectId}). */
  projectId: string;
  /** DKIM-verified flag, threaded into per-row Countdown via DraftCard
   *  when the cluster is expanded. */
  domainVerified?: boolean | null;
  /** Called after any bulk mutation so the parent re-fetches. Bulk loops
   *  fire this once at the end, not per draft. */
  onBulkChange?: () => void;
  /** Called after a single nested DraftCard updates. Post-TanStack-Query
   *  migration the per-row mutation already invalidates the cache; this
   *  callback is kept for callers (e.g. queue.tsx) that want an additional
   *  side-effect when any nested mutation lands. */
  onSingleUpdate?: () => void;
  /** True cohort total for this (triggerRule, status), from cluster-counts.
   *  When > drafts.length the list is paginated and the bulk action should
   *  act on the whole cohort, not just the loaded page. Defaults to
   *  drafts.length when omitted (escalated tab / tests). */
  cohortTotal?: number;
  /** When provided, bulk actions hit the cohort-wide server endpoint with
   *  this selector (acts on EVERY matching draft). When omitted, the card
   *  loops the per-draft endpoints over the loaded `drafts` (legacy path,
   *  used by the escalated tab whose cluster key includes a normalized
   *  reason that has no clean server selector). */
  bulkSelector?: ClusterSelector | null;
}

export type ClusterTab =
  | 'pending'
  | 'escalated'
  | 'auto_sent'
  | 'approved'
  | 'postponed'
  | 'skipped';

const POSTPONE_HOURS: ReadonlyArray<1 | 2 | 3 | 4 | 8 | 24> = [1, 2, 3, 4, 8, 24];

/**
 * Human-readable trigger-rule slug for the cluster header. Mirrors the
 * names founders see in their settings.
 */
function ruleLabel(rule: string): string {
  return rule.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Bucket the exemplar's `escalationReason` into a short structured label
 * for the cluster header. Unknown values (the LLM's freeform self-escalation
 * narratives) collapse to "AI-flagged" — the individual rationales are
 * still rendered per row when the cluster expands.
 */
function escalationBucketLabel(raw: string | null): string {
  if (!raw) return '';
  switch (raw) {
    case 'low_confidence':
      return 'Low confidence';
    case 'topic_not_in_kb':
      return 'Topic not in KB';
    case 'negative_reply_history':
      return 'Negative reply history';
    case 'churn_signal':
      return 'Churn signal';
    case 'user_asked_for_human':
      return 'User asked for human';
    case 'model_self_escalated':
    default:
      return 'AI-flagged';
  }
}

/** Pill tone matching the cluster's status. */
function statusPillVariant(status: Draft['status']): 'pending' | 'approved' | 'sent' | 'skipped' {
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

export function ClusterCard({
  drafts,
  tab,
  projectId,
  domainVerified,
  onBulkChange,
  onSingleUpdate,
  cohortTotal,
  bulkSelector,
}: ClusterCardProps) {
  const exemplar = drafts[0];
  const count = drafts.length;
  const total = cohortTotal ?? count;
  const serverBulk = bulkSelector != null;
  const triggerRule = exemplar.triggerRule;
  const status = exemplar.status;
  const escalationReason = exemplar.escalationReason;

  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<null | 'approve' | 'skip' | 'postpone' | 'sendNow'>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [confirmSendNow, setConfirmSendNow] = useState(false);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const [postponeHours, setPostponeHours] = useState<1 | 2 | 3 | 4 | 8 | 24>(1);

  // ── Bulk actions ──────────────────────────────────────────────────
  //
  // Each loop's per-draft call is independent. Failures are collected so
  // we can surface them to the founder, but a single bad row doesn't
  // abort the rest of the cluster — that would leave the cluster in a
  // half-applied state that's hard to recover from.

  async function runApproveAll(): Promise<void> {
    setBusy('approve');
    setError(null);
    try {
      if (serverBulk && bulkSelector) {
        await approveDraftCluster(projectId, bulkSelector);
      } else {
        const failures: string[] = [];
        for (const d of drafts) {
          try {
            await approveDraft(d.id);
          } catch (err) {
            failures.push(`${d.id.slice(0, 8)}: ${err instanceof Error ? err.message : 'failed'}`);
          }
        }
        if (failures.length > 0) {
          setError(`${failures.length} of ${drafts.length} failed. First: ${failures[0]}`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk approve failed.');
    } finally {
      setConfirmApprove(false);
      setBusy(null);
      onBulkChange?.();
    }
  }

  async function runSkipAll(): Promise<void> {
    setBusy('skip');
    setError(null);
    try {
      if (serverBulk && bulkSelector) {
        await skipDraftCluster(projectId, bulkSelector);
      } else {
        const failures: string[] = [];
        for (const d of drafts) {
          try {
            await skipDraft(d.id);
          } catch (err) {
            failures.push(`${d.id.slice(0, 8)}: ${err instanceof Error ? err.message : 'failed'}`);
          }
        }
        if (failures.length > 0) {
          setError(`${failures.length} of ${drafts.length} failed. First: ${failures[0]}`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk skip failed.');
    } finally {
      setConfirmSkip(false);
      setBusy(null);
      onBulkChange?.();
    }
  }

  async function runPostponeAll(): Promise<void> {
    setBusy('postpone');
    setError(null);
    try {
      if (serverBulk && bulkSelector) {
        await postponeDraftCluster(projectId, bulkSelector, postponeHours);
      } else {
        const failures: string[] = [];
        for (const d of drafts) {
          try {
            await postponeDraft(d.id, postponeHours);
          } catch (err) {
            failures.push(`${d.id.slice(0, 8)}: ${err instanceof Error ? err.message : 'failed'}`);
          }
        }
        if (failures.length > 0) {
          setError(`${failures.length} of ${drafts.length} failed. First: ${failures[0]}`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk postpone failed.');
    } finally {
      setPostponeOpen(false);
      setBusy(null);
      onBulkChange?.();
    }
  }

  async function runSendNow(): Promise<void> {
    setBusy('sendNow');
    setError(null);
    try {
      if (bulkSelector) {
        await sendNowDraftCluster(projectId, bulkSelector);
      } else {
        // No clean server selector — use the exemplar's (triggerRule, status)
        // as the selector. This mirrors the fallback pattern for other actions.
        await sendNowDraftCluster(projectId, { triggerRule, status });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send now failed.');
    } finally {
      setConfirmSendNow(false);
      setBusy(null);
      onBulkChange?.();
    }
  }

  // ── Per-tab action affordances ───────────────────────────────────
  //
  // Needs review:  Skip all · Review individually   (no bulk approve — these
  //                                                   need eyes per the AI's flag)
  // Pending:       Skip all · Postpone all          (approve-all is a footgun
  //                                                   on un-reviewed pending)
  // Approved:      Postpone all · Skip all · Send now (bypass quiet hours)
  // Postponed:     Skip all
  // Auto-sent:     (view only)
  // Skipped:       (view only)
  const showSkipAll =
    tab === 'pending' || tab === 'escalated' || tab === 'approved' || tab === 'postponed';
  const showApproveAll = tab === 'escalated' || tab === 'pending';
  const showPostponeAll = tab === 'pending' || tab === 'approved';
  // Send now is available for approved clusters (and escalated, where approve is also shown).
  // It marks drafts forceSend+approved+deadline=now so the next cron tick delivers them
  // immediately, bypassing quiet hours.
  const showSendNow = tab === 'approved' || tab === 'escalated';

  return (
    <div className="border-b-[1.5px] border-line last:border-b-0 bg-paper">
      {/* Header row */}
      <div className="px-5 py-4 space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-serif text-[15px] font-medium text-charcoal">
                {ruleLabel(triggerRule)}
              </p>
              <Pill variant={statusPillVariant(status)} className="shrink-0">
                {total} drafts
              </Pill>
              {escalationReason && tab === 'escalated' && (
                <span className="inline-flex items-center px-2 py-0.5 rounded bg-mustard/10 text-mustard font-mono text-[10px] uppercase tracking-[0.18em]">
                  {escalationBucketLabel(escalationReason)}
                </span>
              )}
            </div>
            <p className="text-[13px] text-charcoal-soft mt-1 line-clamp-1">
              {summaryFor(tab, count, exemplar)}
            </p>
            {total > count && (
              <p className="text-[12px] text-charcoal-soft mt-0.5">
                {count} of {total} loaded — bulk actions apply to all {total}.
              </p>
            )}
          </div>
        </div>

        {error && (
          <p className="text-[12px] text-rust" role="alert">
            {error}
          </p>
        )}

        {/* Bulk action row */}
        <div className="flex items-center flex-wrap gap-2 pt-1">
          {showApproveAll && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => setConfirmApprove(true)}
            >
              Approve all {total}
            </Button>
          )}
          {showSkipAll && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => setConfirmSkip(true)}
            >
              Skip all {total}
            </Button>
          )}
          {showPostponeAll && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => setPostponeOpen(true)}
            >
              Postpone all
            </Button>
          )}
          {showSendNow && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => setConfirmSendNow(true)}
            >
              Send now
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((e) => !e)}
            aria-expanded={expanded}
          >
            {expanded
              ? 'Hide rows ▴'
              : total > count
                ? `Show ${count} loaded ▾`
                : `Show all ${count} ▾`}
          </Button>
        </div>
      </div>

      {/* Expanded per-row list */}
      {expanded && (
        <div className="border-t-[1.5px] border-line bg-cream">
          {drafts.map((d) => (
            <DraftCard
              key={d.id}
              draft={d}
              projectId={projectId}
              onUpdate={() => onSingleUpdate?.()}
              domainVerified={domainVerified}
            />
          ))}
        </div>
      )}

      {/* Confirm: Approve all */}
      <Dialog open={confirmApprove} onOpenChange={setConfirmApprove}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve {total} drafts?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-charcoal-soft">
            You're about to approve <strong>{total}</strong> emails, each going to a different user.
            They'll send at their individual deadlines (autopilot-style).
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmApprove(false)}
              disabled={busy !== null}
            >
              Cancel
            </Button>
            <Button onClick={() => void runApproveAll()} disabled={busy !== null}>
              {busy === 'approve' ? 'Approving…' : `Approve all ${total}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm: Skip all */}
      <Dialog open={confirmSkip} onOpenChange={setConfirmSkip}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Skip {total} drafts?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-charcoal-soft">
            Skipping is reversible — the trigger rule will regenerate a fresh draft on its next tick
            if the user still qualifies.
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmSkip(false)}
              disabled={busy !== null}
            >
              Cancel
            </Button>
            <Button onClick={() => void runSkipAll()} disabled={busy !== null}>
              {busy === 'skip' ? 'Skipping…' : `Skip all ${total}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm: Send now */}
      <Dialog open={confirmSendNow} onOpenChange={setConfirmSendNow}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send {total} drafts now?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-charcoal-soft">
            This bypasses quiet hours and sends all <strong>{total}</strong> approved drafts
            immediately. The next cron tick (within ~1 minute) will deliver them.
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmSendNow(false)}
              disabled={busy !== null}
            >
              Cancel
            </Button>
            <Button onClick={() => void runSendNow()} disabled={busy !== null}>
              {busy === 'sendNow' ? 'Sending…' : `Send all ${total} now`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Postpone */}
      <Dialog open={postponeOpen} onOpenChange={setPostponeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Postpone {total} drafts</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-charcoal-soft">
            Push each draft's deadline forward by the selected interval. Quiet hours still apply.
          </p>
          <Select
            value={String(postponeHours)}
            onValueChange={(v) => setPostponeHours(Number(v) as 1 | 2 | 3 | 4 | 8 | 24)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {POSTPONE_HOURS.map((h) => (
                <SelectItem key={h} value={String(h)}>
                  {h} hour{h === 1 ? '' : 's'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPostponeOpen(false)}
              disabled={busy !== null}
            >
              Cancel
            </Button>
            <Button onClick={() => void runPostponeAll()} disabled={busy !== null}>
              {busy === 'postpone' ? 'Postponing…' : 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * One-liner that previews the cluster contents. Different per tab so the
 * founder sees the most decision-relevant info first.
 */
function summaryFor(tab: ClusterTab, count: number, exemplar: Draft): string {
  switch (tab) {
    case 'escalated':
      return exemplar.escalationReason
        ? `All ${count} flagged the same way — review one, decide for the cohort.`
        : `${count} drafts the AI escalated for review.`;
    case 'pending':
      return `${count} drafts queued, each with its own deadline.`;
    case 'approved':
      return `${count} drafts you approved — sending at their deadlines.`;
    case 'postponed':
      return `${count} drafts pushed forward — each will retry on its new deadline.`;
    case 'auto_sent':
      return `${count} drafts sent automatically.`;
    case 'skipped':
      return `${count} drafts skipped — no email went out.`;
  }
}
