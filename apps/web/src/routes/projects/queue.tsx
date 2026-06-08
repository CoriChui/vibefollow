// Queue route — TanStack Query (phase 1 of route-cache retirement).
//
// Data layer is now four hooks in `@/lib/hooks/drafts`:
//   - useDrafts(projectId, { status }) — per-tab list, 10s polling
//   - useDraftCounts(projectId) — per-status badge counts, 10s polling
//   - useApproveDraft / useEditDraft / useSkipDraft / usePostponeDraft —
//     mutations that invalidate the queries above on success, so the UI
//     reconciles without manual setState plumbing.
//
// The previous hand-rolled `draftsByTab` / `totalsByTab` / `pollingRef` /
// `fetchAllCounts` / `handleDraftUpdate` ceremony is all gone — TanStack
// owns it now.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useChatContext } from '@/lib/chat-context';
import { DateTime, Duration } from 'luxon';
import { type Draft } from '@/lib/drafts-client';
import {
  useDraftsInfinite,
  useDraftCounts,
  useClusterCounts,
  useApproveDraft,
  useEditDraft,
  usePostponeDraft,
  useSkipDraft,
} from '@/lib/hooks/drafts';
import { useSettings } from '@/lib/hooks/settings';
import { useEmailDomain } from '@/lib/hooks/email-domain';
import { qk } from '@/lib/query-keys';
import { BenchmarksStrip } from '@/components/benchmarks-strip';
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetTitle,
  SheetClose,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { SectionHead } from '@/components/ui/section-head';
import { EmptyCard } from '@/components/ui/empty-card';
import { Pill } from '@/components/ui/badge';
import { IntentChip } from '@/components/intent-chip';
import { toneVariant } from './replies';
import { Skeleton } from '@/components/ui/skeleton';
import { CohortCard } from '@/components/cohort-card';
import { ClusterCard } from '@/components/cluster-card';
import { useIsBelow } from '@/lib/viewport';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
// The 10s draft-queue polling cadence lives inside useDrafts /
// useDraftCounts now (refetchInterval prop on each query).
const COUNTDOWN_INTERVAL_MS = 1_000;

type DraftStatus = Draft['status'];

// Subset of DraftStatus surfaced as tabs on the queue. The full enum
// (in services/api/prisma/schema.prisma) also includes `edited`,
// `expired`, and `pending_reply` — still accessible only via SQL until
// they get their own tabs (see test plan, R1 follow-ups).
//
// `escalated` gained a dedicated tab on 2026-05-25 because escalated
// drafts are the AI's "human, please look at this" signal — leaving
// them invisible meant the entire safety-net hung in Postgres with
// no founder surface. The tab uses the same row affordances as
// `pending` (Approve / Edit / Skip) but additionally renders the
// `escalation_reason` text so founders can see WHY the AI escalated.
type QueueTab = 'pending' | 'escalated' | 'auto_sent' | 'approved' | 'postponed' | 'skipped';

const TAB_LABELS: Record<QueueTab, string> = {
  pending: 'Pending',
  escalated: 'Needs review',
  auto_sent: 'Auto-sent',
  approved: 'Approved',
  postponed: 'Postponed',
  skipped: 'Skipped',
};

/** Resolve the `?tab=` deep-link param (from Mission Control's pipeline) to a
 *  valid QueueTab, falling back to 'pending' for missing/unknown values. */
export function tabFromParam(param: string | null): QueueTab {
  const valid = Object.keys(TAB_LABELS) as QueueTab[];
  return param !== null && (valid as string[]).includes(param) ? (param as QueueTab) : 'pending';
}

/** Maps DraftStatus to a mid-century Pill variant. */
function statusPillVariant(status: DraftStatus): 'pending' | 'approved' | 'sent' | 'skipped' {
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

/** Human-readable label for the Pill body. */
function statusLabel(status: DraftStatus): string {
  switch (status) {
    case 'auto_sent':
      return 'Auto-sent';
    default:
      return status.charAt(0).toUpperCase() + status.slice(1);
  }
}

/**
 * Groups a flat list of drafts into three render forms:
 *
 *   - `cohort`  — drafts sharing an explicit `cohortDraftId` (a
 *     founder-initiated voice campaign or similar). Rendered via
 *     `CohortCard`, uses the existing cohort bulk-action endpoints.
 *
 *   - `cluster` — implicit clusters: 3+ drafts that share
 *     `(triggerRule, status)` and (on the "Needs review" tab) the same
 *     `escalationReason`. Generated by the trigger engine in distinct
 *     ticks but actionable as a group. Rendered via `ClusterCard`;
 *     bulk actions loop over the per-draft endpoints.
 *
 *   - `single`  — anything that didn't fit a group of 3+.
 *
 * Order is deterministic: the first draft of each group fixes the group's
 * position in the original `createdAt asc` sort.
 */
type DraftGroup =
  | { kind: 'cohort'; cohortDraftId: string; drafts: Draft[] }
  | { kind: 'cluster'; key: string; drafts: Draft[] }
  | { kind: 'single'; draft: Draft };

/** Minimum cluster size below which we render rows individually. Below
 *  this, the cluster card is more visual noise than it saves. */
const CLUSTER_MIN_SIZE = 3;

/**
 * Set of structured escalation-reason slugs produced by the tagger
 * (`services/api/src/modules/ai-engine/validators/escalation-tagger.ts`).
 * Anything outside this set is a model-authored freeform rationale that
 * came in via the `escalate_to_human=true` branch — those are unique per
 * draft and would defeat clustering if used as-is. We bucket them all
 * under `model_self_escalated` for cluster-key purposes; the original
 * per-row text is still rendered in the "AI flagged" banner.
 */
const STRUCTURED_ESCALATION_REASONS: ReadonlySet<string> = new Set([
  'model_self_escalated',
  'low_confidence',
  'topic_not_in_kb',
  'negative_reply_history',
  'churn_signal',
  'user_asked_for_human',
]);

function normalizeEscalationReason(raw: string | null | undefined): string {
  if (!raw) return 'no_reason';
  return STRUCTURED_ESCALATION_REASONS.has(raw) ? raw : 'model_self_escalated';
}

/**
 * Human-readable text for the inline "AI flagged" banner. Prefers the
 * model's freeform narrative when available (the structured slug is too
 * terse for founder review). Falls back to a translated slug, then to a
 * generic catch-all.
 *
 * Legacy rows (pre-2026-05-25) may carry the narrative in
 * `escalationReason` itself rather than in `escalationNotes` — render it
 * verbatim in that case.
 */
function escalationLabel(reason: string | null, notes: string | null): string {
  if (notes && notes.trim().length > 0) return notes;
  if (!reason) return 'AI flagged this draft for review';
  if (!STRUCTURED_ESCALATION_REASONS.has(reason)) return reason;
  switch (reason) {
    case 'low_confidence':
      return 'Low confidence in this draft';
    case 'topic_not_in_kb':
      return "User's situation isn't covered by the knowledge base";
    case 'negative_reply_history':
      return 'User has a negative reply on record';
    case 'churn_signal':
      return 'User just transitioned from paid to cancelled';
    case 'user_asked_for_human':
      return 'User asked to speak with a human';
    case 'model_self_escalated':
    default:
      return 'AI flagged this draft for review';
  }
}

/**
 * Compute the implicit-cluster key for a draft given the active tab.
 * Drafts sharing the same key collapse into one ClusterCard.
 *
 * The key always includes status — drafts in different lifecycle states
 * are different decisions and shouldn't bulk together. The active-tab
 * filter usually makes this redundant (one tab → one status), but tests
 * (and a future "All" tab) can land mixed-status payloads and we want
 * those rendered correctly.
 *
 * Per tab:
 *   - escalated:  rule + status + normalized escalation reason. We collapse
 *                 the LLM's freeform self-escalation strings into a single
 *                 `model_self_escalated` bucket so 40 welcomes flagged for
 *                 the same underlying reason cluster together instead of
 *                 each rendering as its own row.
 *   - other tabs: rule + status — same template, same lifecycle moment.
 *
 * Returning null forces a single row.
 */
function clusterKeyFor(draft: Draft, tab: QueueTab): string | null {
  if (tab === 'escalated') {
    return `${draft.triggerRule}|${draft.status}|${normalizeEscalationReason(draft.escalationReason)}`;
  }
  return `${draft.triggerRule}|${draft.status}`;
}

function groupByCohort(drafts: Draft[], tab: QueueTab): DraftGroup[] {
  // Pass 1: collect explicit cohorts AND a tentative bucketing by cluster
  //         key. We don't decide cluster-vs-single until pass 2 because
  //         clusters need to clear the size threshold.
  const groups: DraftGroup[] = [];
  const cohortIndex = new Map<string, number>();
  const clusterBuckets = new Map<string, Draft[]>();
  const remaining: Array<{ draft: Draft; clusterKey: string | null }> = [];

  for (const d of drafts) {
    const cid = d.cohortDraftId ?? null;
    if (cid) {
      const at = cohortIndex.get(cid);
      if (at === undefined) {
        cohortIndex.set(cid, groups.length);
        groups.push({ kind: 'cohort', cohortDraftId: cid, drafts: [d] });
      } else {
        const existing = groups[at];
        if (existing.kind === 'cohort') existing.drafts.push(d);
      }
      continue;
    }
    const ck = clusterKeyFor(d, tab);
    if (ck !== null) {
      const bucket = clusterBuckets.get(ck);
      if (bucket) bucket.push(d);
      else clusterBuckets.set(ck, [d]);
    }
    remaining.push({ draft: d, clusterKey: ck });
  }

  // Pass 2: walk in original order. The first time we hit a draft whose
  //         bucket is >= CLUSTER_MIN_SIZE, emit ONE cluster card. Later
  //         drafts in the same bucket are absorbed silently. Buckets
  //         below the threshold fall through to single rows.
  const clusterEmitted = new Set<string>();
  for (const { draft, clusterKey } of remaining) {
    if (clusterKey !== null) {
      const bucket = clusterBuckets.get(clusterKey);
      if (bucket && bucket.length >= CLUSTER_MIN_SIZE) {
        if (!clusterEmitted.has(clusterKey)) {
          groups.push({ kind: 'cluster', key: clusterKey, drafts: bucket });
          clusterEmitted.add(clusterKey);
        }
        continue;
      }
    }
    groups.push({ kind: 'single', draft });
  }
  return groups;
}

/**
 * Resolves the label shown for a non-terminal draft's deadline cell.
 *   - future deadline → live `hh:mm:ss` countdown
 *   - past deadline + DKIM not verified → "Awaiting domain verification"
 *   - past deadline + DKIM verified     → "Sending soon" (cron will pick it up)
 *
 * Previously this returned the bare literal "Sending..." for any past-deadline
 * draft, which read as "send in progress" but really meant "the timer ran out
 * and we're waiting on something." The DKIM-aware split makes the actual
 * blocker legible to the founder.
 */
function computeCountdown(deadlineAt: string, domainVerified: boolean): string {
  const deadline = DateTime.fromISO(deadlineAt, { zone: 'UTC' });
  const now = DateTime.utc();
  const diff = deadline.diff(now, ['hours', 'minutes', 'seconds']);
  if (diff.as('seconds') <= 0) {
    return domainVerified ? 'Sending soon' : 'Awaiting domain verification';
  }
  const dur = Duration.fromObject({
    hours: Math.floor(diff.hours),
    minutes: Math.floor(diff.minutes),
    seconds: Math.floor(diff.seconds),
  });
  return dur.toFormat('hh:mm:ss');
}

function useCountdown(deadlineAt: string, domainVerified: boolean): string {
  const [display, setDisplay] = useState<string>(() =>
    computeCountdown(deadlineAt, domainVerified),
  );
  useEffect(() => {
    setDisplay(computeCountdown(deadlineAt, domainVerified));
    const id = setInterval(
      () => setDisplay(computeCountdown(deadlineAt, domainVerified)),
      COUNTDOWN_INTERVAL_MS,
    );
    return () => clearInterval(id);
  }, [deadlineAt, domainVerified]);
  return display;
}

// Terminal statuses don't have a meaningful "time left" — they're done.
// Render the relevant past timestamp instead so the timer doesn't lie.
function formatRelativePast(iso: string | null): string {
  if (!iso) return '';
  const dt = DateTime.fromISO(iso, { zone: 'utc' });
  const diffMin = Math.round(DateTime.utc().diff(dt, 'minutes').minutes);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return `${Math.round(diffH / 24)}d ago`;
}

// Sub-component: live countdown cell. Only ticks for "still might send"
// statuses; terminal rows (auto_sent / skipped / expired) show a static
// timestamp instead so the countdown doesn't keep counting toward a
// deadline that no longer matters. `domainVerified=null` means "unknown
// yet" (queue is still fetching); the ticker treats it as conservatively
// verified so the past-deadline label doesn't flash "Awaiting domain
// verification" before the truth arrives.
// Exported so the compact per-recipient row inside a cluster card can
// reuse the exact same countdown semantics without duplication.
export function Countdown({
  draft,
  domainVerified,
}: {
  draft: Draft;
  domainVerified: boolean | null;
}) {
  // Render a static label for terminal statuses — short-circuit before
  // arming the countdown setInterval.
  if (draft.status === 'auto_sent') {
    return (
      <span className="font-mono text-[12px] text-charcoal-soft" role="status">
        Sent {formatRelativePast(draft.sentAt ?? draft.updatedAt)}
      </span>
    );
  }
  if (draft.status === 'skipped') {
    return (
      <span className="font-mono text-[12px] text-charcoal-soft" role="status">
        Skipped {formatRelativePast(draft.skippedAt ?? draft.updatedAt)}
      </span>
    );
  }
  if (draft.status === 'expired') {
    return (
      <span className="font-mono text-[12px] text-charcoal-soft" role="status">
        Expired {formatRelativePast(draft.updatedAt)}
      </span>
    );
  }
  // Escalated drafts never auto-send — the deadline is informational
  // and the cron skips them. Showing "Sending soon" (which the ticker
  // would produce for any past-deadline row with DKIM verified) reads
  // as "this is about to go out," which is the opposite of what
  // escalated means. Static label instead — the row is parked on
  // the founder's review queue until they Approve / Edit / Skip it.
  if (draft.status === 'escalated') {
    return (
      <span className="font-mono text-[12px] text-mustard" role="status">
        Awaiting your review
      </span>
    );
  }
  return <CountdownTicker deadlineAt={draft.deadlineAt} domainVerified={domainVerified ?? true} />;
}

function CountdownTicker({
  deadlineAt,
  domainVerified,
}: {
  deadlineAt: string;
  domainVerified: boolean;
}) {
  const display = useCountdown(deadlineAt, domainVerified);
  const isPastDeadline = display === 'Sending soon' || display === 'Awaiting domain verification';
  return (
    <span
      role="status"
      aria-live="polite"
      className={`font-mono tabular-nums text-[13px] font-medium ${isPastDeadline ? 'text-rust font-semibold' : 'text-charcoal'}`}
    >
      {display}
    </span>
  );
}

// ─── Edit / Postpone / Skip dialogs (logic unchanged) ────────────────────────

interface EditFormState {
  subject: string;
  bodyText: string;
}

function DraftActions({
  draft,
  projectId,
  onUpdate,
  onRequestPreview,
}: {
  draft: Draft;
  projectId: string;
  /**
   * Vestigial callback for back-compat with cluster-card / cohort-card —
   * mutations now invalidate the queue's TanStack Query cache so the parent
   * doesn't need to merge the updated draft into local state. Still called
   * after success for callers that haven't been migrated yet.
   */
  onUpdate?: (updated: Draft) => void;
  /**
   * Callback to open the read-only draft preview dialog. Hosted by
   * `DraftCard` so clicking the row body and clicking "View" in the
   * action menu open the same dialog state.
   */
  onRequestPreview?: () => void;
}) {
  const [approveOpen, setApproveOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const [skipOpen, setSkipOpen] = useState(false);
  const [editForm, setEditForm] = useState<EditFormState>({
    subject: draft.subject,
    bodyText: draft.bodyText,
  });
  const [postponeHours, setPostponeHours] = useState<1 | 2 | 3 | 4 | 8 | 24>(1);

  const approveMutation = useApproveDraft(projectId);
  const editMutation = useEditDraft(projectId);
  const postponeMutation = usePostponeDraft(projectId);
  const skipMutation = useSkipDraft(projectId);

  const loading =
    approveMutation.isPending ||
    editMutation.isPending ||
    postponeMutation.isPending ||
    skipMutation.isPending;

  async function handleApprove() {
    try {
      const updated = await approveMutation.mutateAsync(draft.id);
      onUpdate?.(updated);
      setApproveOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to approve draft');
    }
  }

  async function handleEditSubmit() {
    try {
      const updated = await editMutation.mutateAsync({
        id: draft.id,
        body: { subject: editForm.subject, bodyText: editForm.bodyText },
      });
      onUpdate?.(updated);
      setEditOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to edit draft');
    }
  }

  async function handlePostponeSubmit() {
    try {
      const updated = await postponeMutation.mutateAsync({ id: draft.id, hours: postponeHours });
      onUpdate?.(updated);
      setPostponeOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to postpone draft');
    }
  }

  async function handleSkipConfirm() {
    try {
      const updated = await skipMutation.mutateAsync(draft.id);
      onUpdate?.(updated);
      setSkipOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to skip draft');
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Actions for draft ${draft.id}`}
            disabled={loading}
            // The shadcn ghost variant alone renders almost invisibly here.
            // Add a 1.5 px charcoal border, taller hit area, and stronger
            // ··· glyph weight so the trigger is discoverable next to the
            // status pill + countdown timer that already crowd this corner.
            // At <md the trigger expands to 44px to honour the WCAG touch
            // target floor (M2). On md+ the original 32px tight density
            // is preserved so the queue stays scannable on desktop.
            className="border-[1.5px] border-charcoal/40 hover:border-charcoal hover:bg-cream-warm rounded-pill h-11 w-11 md:h-8 md:w-9 p-0 text-charcoal text-base font-bold leading-none"
          >
            ···
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          // Bump z-index above the row's status pill (the only local override
          // still needed after the systemic shadcn-token fix in tailwind.config.ts;
          // the default `z-50` was being overlapped by the next row's pending pill).
          className="z-[60] min-w-[160px]"
        >
          {onRequestPreview && (
            <DropdownMenuItem
              onSelect={() => {
                onRequestPreview();
              }}
              aria-label={`View draft ${draft.id}`}
              className="text-charcoal font-medium px-3 py-2 rounded-md cursor-pointer"
            >
              View full email
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              setApproveOpen(true);
            }}
            aria-label={`Approve draft ${draft.id}`}
            className="text-charcoal font-medium px-3 py-2 rounded-md cursor-pointer"
          >
            Approve
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setEditForm({ subject: draft.subject, bodyText: draft.bodyText });
              setEditOpen(true);
            }}
            aria-label={`Edit draft ${draft.id}`}
            className="text-charcoal font-medium px-3 py-2 rounded-md cursor-pointer"
          >
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setPostponeOpen(true);
            }}
            aria-label={`Postpone draft ${draft.id}`}
            className="text-charcoal font-medium px-3 py-2 rounded-md cursor-pointer"
          >
            Postpone
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setSkipOpen(true);
            }}
            aria-label={`Skip draft ${draft.id}`}
            // Skip is destructive — rust text by default; on hover/focus flip to
            // full rust background + cream text for high contrast (the previous
            // `bg-rust/10` against `text-rust` produced rust-on-rust-tint which
            // washed out the label).
            className="text-rust font-medium px-3 py-2 rounded-md cursor-pointer focus:bg-rust focus:text-cream hover:bg-rust hover:text-cream data-[highlighted]:bg-rust data-[highlighted]:text-cream"
          >
            Skip
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Edit dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit draft</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <Label htmlFor={`subject-${draft.id}`}>Subject</Label>
              <Input
                id={`subject-${draft.id}`}
                value={editForm.subject}
                onChange={(e) => setEditForm((f) => ({ ...f, subject: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`body-${draft.id}`}>Body</Label>
              <Textarea
                id={`body-${draft.id}`}
                rows={6}
                value={editForm.bodyText}
                onChange={(e) => setEditForm((f) => ({ ...f, bodyText: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="touch"
              onClick={() => setEditOpen(false)}
              disabled={loading}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="touch"
              onClick={() => {
                void handleEditSubmit();
              }}
              disabled={loading}
              aria-label="Save edits"
            >
              {loading ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Postpone dialog */}
      <Dialog open={postponeOpen} onOpenChange={setPostponeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Postpone draft</DialogTitle>
          </DialogHeader>
          <div className="py-2 space-y-2">
            <Label htmlFor={`postpone-hours-${draft.id}`}>Delay by</Label>
            <Select
              value={String(postponeHours)}
              onValueChange={(v) => setPostponeHours(Number(v) as 1 | 2 | 3 | 4 | 8 | 24)}
            >
              <SelectTrigger id={`postpone-hours-${draft.id}`} aria-label="Hours to postpone">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {([1, 2, 3, 4, 8, 24] as const).map((h) => (
                  <SelectItem key={h} value={String(h)}>
                    {h} hour{h !== 1 ? 's' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPostponeOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="touch"
              onClick={() => {
                void handlePostponeSubmit();
              }}
              disabled={loading}
              aria-label={`Postpone draft by ${postponeHours} hours`}
            >
              {loading ? 'Postponing…' : 'Postpone'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Approve confirm dialog */}
      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve this draft?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-charcoal-soft py-2">
            Once approved, this draft will auto-send at its deadline (sooner if quiet hours allow).
            You can still skip it before then.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setApproveOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
              size="touch"
              onClick={() => {
                void handleApprove();
              }}
              disabled={loading}
              aria-label="Confirm approve draft"
            >
              {loading ? 'Approving…' : 'Approve'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Skip confirm dialog */}
      <Dialog open={skipOpen} onOpenChange={setSkipOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Skip this draft?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-charcoal-soft py-2">
            Skipping is permanent — this draft will never be sent.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSkipOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="touch"
              onClick={() => {
                void handleSkipConfirm();
              }}
              disabled={loading}
              aria-label="Confirm skip draft"
            >
              {loading ? 'Skipping…' : 'Skip'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── Draft card — mid-century styled, semantics preserved for test compat ─────

// Exported for reuse by /projects/dashboard (R16) so the queue snippet on the
// dashboard renders rows that are byte-for-byte identical to the full queue.
// `domainVerified` is optional + nullable: callers that haven't yet wired the
// domain-status fetch pass `null` / undefined and the countdown defaults to
// the conservative "verified" past-deadline label.
export function DraftCard({
  draft,
  projectId,
  onUpdate,
  domainVerified,
}: {
  draft: Draft;
  /** Project id is required so DraftActions can target the right mutation cache. */
  projectId: string;
  onUpdate?: (d: Draft) => void;
  domainVerified?: boolean | null;
}) {
  const reply = draft.latestReply ?? null;
  const [previewOpen, setPreviewOpen] = useState(false);
  // Recipient identity for the row + preview header. Null when the
  // customer's events API payload omitted email.
  const recipient = draft.trackedUserEmail ?? null;
  return (
    <div className="border-b-[1.5px] border-line last:border-b-0 bg-paper hover:bg-cream transition-colors">
      {/* Top row — clicking anywhere on the content area opens the
          read-only preview. The action button below is intentionally
          NOT inside this button so its own click handlers fire. */}
      <button
        type="button"
        onClick={() => setPreviewOpen(true)}
        className="block w-full text-left px-5 py-4 space-y-1 hover:bg-cream-warm/40 transition-colors"
        aria-label={`Preview draft: ${draft.subject}`}
      >
        <div className="flex items-start justify-between gap-4">
          <p className="font-serif text-[15px] font-medium text-charcoal leading-snug [font-variation-settings:'opsz'_14,'SOFT'_30] flex-1 min-w-0 truncate">
            {draft.subject}
          </p>
          <Pill variant={statusPillVariant(draft.status)} className="shrink-0">
            {statusLabel(draft.status)}
          </Pill>
        </div>
        {recipient && (
          <p
            className="font-mono text-[11px] text-charcoal-soft truncate"
            data-testid={`draft-recipient-${draft.id}`}
          >
            → {recipient}
          </p>
        )}
        <p className="text-[13px] text-charcoal-soft line-clamp-2">
          {draft.bodyText.slice(0, 200)}
          {draft.bodyText.length > 200 ? '…' : ''}
        </p>
        {/* Escalation rationale — surfaced inline on the "Needs review"
            tab so the founder can decide approve / edit / skip without
            opening the row. `escalationReason` is a structured slug
            (low_confidence, topic_not_in_kb, etc.); `escalationNotes`
            carries the model's freeform narrative when it self-escalated.
            We prefer the narrative when available, else render a human
            label for the slug. Legacy rows (pre-2026-05-25) may carry the
            narrative in `escalationReason` itself — `escalationLabel`
            below detects that and renders it verbatim. */}
        {draft.status === 'escalated' && (draft.escalationReason || draft.escalationNotes) && (
          <div
            className="mt-2 rounded border-l-[3px] border-l-mustard bg-mustard/10 px-3 py-1.5 text-[12px] text-charcoal"
            data-testid={`draft-escalation-${draft.id}`}
          >
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-mustard mr-2">
              AI flagged
            </span>
            {escalationLabel(draft.escalationReason, draft.escalationNotes ?? null)}
          </div>
        )}
        {/* Reply analysis (R14): inline tone + intent chips when an inbound
            reply has been received and the AI has classified it. */}
        {reply && (reply.tone || reply.intent) && (
          <div
            className="flex flex-wrap items-center gap-2 pt-1"
            data-testid={`draft-reply-analysis-${draft.id}`}
            aria-label="Reply analysis"
          >
            <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft">
              reply
            </span>
            {reply.tone && (
              <Pill variant={toneVariant(reply.tone)} className="shrink-0">
                {reply.tone}
              </Pill>
            )}
            {reply.intent && <IntentChip intent={reply.intent} />}
          </div>
        )}
      </button>
      {/* Footer row */}
      <div className="px-5 pb-3 flex items-center justify-between">
        <Countdown draft={draft} domainVerified={domainVerified ?? null} />
        <DraftActions
          draft={draft}
          projectId={projectId}
          onUpdate={onUpdate}
          onRequestPreview={() => setPreviewOpen(true)}
        />
      </div>
      <DraftPreviewDialog
        draft={draft}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        recipient={recipient}
      />
    </div>
  );
}

/**
 * DraftPreviewDialog — read-only full-draft view.
 *
 * Founder UX 2026-05-27: the queue row snippet truncates at ~200 chars,
 * which is enough to scan but not enough to audit. Founders need to
 * confirm "is this email actually good?" without entering edit mode.
 * Opened by clicking the row body OR via the "View full email" item in
 * the action menu. No edit affordances inside — Edit lives in its own
 * dialog from the action menu.
 */
function DraftPreviewDialog({
  draft,
  open,
  onOpenChange,
  recipient,
}: {
  draft: Draft;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipient: string | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-serif text-[20px] leading-snug">{draft.subject}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {recipient && (
            <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
              To <span className="text-charcoal normal-case tracking-normal">{recipient}</span>
            </div>
          )}
          {/* Body — preserve whitespace + line breaks; the snippet's
              line-clamp dropped them so this is the first place the
              founder sees the prose intact. */}
          <div className="whitespace-pre-wrap text-[14px] leading-[1.6] text-charcoal">
            {draft.bodyText}
          </div>
          {draft.ctaUrl && (
            <div className="pt-2 border-t-[1.5px] border-line">
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mb-1">
                Call to action
              </div>
              <a
                href={draft.ctaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-teal-deep underline text-[13px] break-all"
              >
                {draft.ctaText || draft.ctaUrl}
              </a>
            </div>
          )}
          {draft.reasoning && (
            <div className="pt-2 border-t-[1.5px] border-line">
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mb-1">
                AI reasoning
              </div>
              <div className="text-[12px] text-charcoal-soft whitespace-pre-wrap">
                {draft.reasoning}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded layout: SectionHead (eyebrow + heading + sub), benchmarks
// strip card, tab toolbar, and a list of draft rows. Dimensions match the real
// components so the chrome doesn't shift when data lands.

function QueueDraftRowSkeleton({ escalated = false }: { escalated?: boolean } = {}) {
  return (
    <div className="border-b-[1.5px] border-line last:border-b-0 bg-paper">
      <div className="px-5 py-4 space-y-1">
        <div className="flex items-start justify-between gap-4">
          <Skeleton className="h-[18px] w-3/5" />
          <Skeleton className="h-[22px] w-16 rounded-pill" />
        </div>
        <Skeleton className="h-[14px] w-full mt-1.5" />
        <Skeleton className="h-[14px] w-4/5" />
        {/* Escalation rationale banner — same dimensions as the real
            DraftCard block at queue.tsx:744-754 (mt-2 + rounded +
            border-l-[3px] + px-3 py-1.5 + 12px text → ~28px tall when
            collapsed by line-clamp). Only rendered when the active tab
            is Needs-review; on other tabs the slot stays empty so
            mounted skeleton heights match. */}
        {escalated && <Skeleton className="h-[28px] w-full mt-2 rounded border-l-[3px]" />}
      </div>
      <div className="px-5 pb-3 flex items-center justify-between">
        <Skeleton className="h-[14px] w-20" />
        <Skeleton className="h-8 w-9 rounded-pill" />
      </div>
    </div>
  );
}

function QueueSkeleton({ activeTab = 'pending' }: { activeTab?: QueueTab } = {}) {
  // Mirror DraftCard's conditional escalation block in the row skeleton
  // when the cold-start landing tab is "Needs review", so the page
  // doesn't jump 28px the moment escalated drafts paint.
  const escalated = activeTab === 'escalated';
  return (
    <div
      className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-6 md:space-y-8"
      aria-busy="true"
      aria-label="Loading drafts"
    >
      {/* Skeleton-parity rule (founder feedback 2026-05-26): only mask
          backend-loaded data (rows + benchmark numbers). Eyebrow,
          heading (static fallback string), sub, tab labels, and
          filter-button label render as real text/components. */}
      <SectionHead
        eyebrow="Draft queue"
        heading="Queue"
        sub="Auto-pilot status is loading… drafts will auto-send at their deadline once verified."
      />

      {/* Benchmarks strip — render the real component so its own
          internal 9-block skeleton paints while data loads. Matches
          what the loaded page actually shows; no redundant placeholder. */}
      <BenchmarksStrip />

      {/* Toolbar — render the real tab chips (labels only, since the
          per-tab counts require data) and a disabled filter button so
          the chrome is byte-identical to the loaded state. */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex gap-1 border-[1.5px] border-charcoal rounded-card bg-cream-warm p-1 overflow-x-auto max-w-full">
          {(Object.keys(TAB_LABELS) as QueueTab[]).map((tab) => (
            <span
              key={tab}
              className={[
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[14px] text-[12px] font-medium font-sans whitespace-nowrap shrink-0',
                tab === activeTab ? 'bg-charcoal text-cream' : 'text-charcoal-soft',
              ].join(' ')}
            >
              {TAB_LABELS[tab]}
            </span>
          ))}
        </div>
        <div className="flex-1" />
        <Button variant="default" size="sm" disabled>
          Filter by trigger ▾
        </Button>
      </div>

      {/* Draft list */}
      <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <QueueDraftRowSkeleton key={i} escalated={escalated} />
        ))}
      </div>
    </div>
  );
}

// ─── Main Queue component ─────────────────────────────────────────────────────

export function Queue() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [searchParams] = useSearchParams();
  // Initialize the tab from the `?tab=` deep-link (Mission Control's pipeline
  // stages link here pre-filtered). Read once on mount.
  const [activeTab, setActiveTab] = useState<QueueTab>(() => tabFromParam(searchParams.get('tab')));
  const [, setChatContext] = useChatContext();
  const isMobile = useIsBelow('md');
  // Filter bottom-sheet visibility — only used at <md per M2 §5.3. The
  // existing trigger-filter state stays the source of truth for both the
  // desktop dropdown and the mobile sheet so the filter persists across
  // tab + viewport changes.
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  useEffect(() => {
    setChatContext({ kind: 'queue' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);

  const [triggerFilter, setTriggerFilter] = useState<string | null>(null);

  // ── Queries ───────────────────────────────────────────────────────────────
  // The drafts query keys are scoped per (projectId, tab) so switching tabs
  // hits separate cache entries (instant on revisit) — but mutations
  // invalidate ['drafts', projectId] which covers ALL tabs in one call.
  const draftsQuery = useDraftsInfinite(projectId, { status: activeTab });
  const countsQuery = useDraftCounts(projectId);
  const clusterCountsQuery = useClusterCounts(projectId);
  const settingsQuery = useSettings(projectId);
  const emailDomainQuery = useEmailDomain(projectId);

  // Flatten the paginated pages into a single list. The total comes from the
  // newest page's meta (the API returns the same `total` on every page since
  // page-size doesn't change mid-walk).
  const tabDrafts = useMemo(
    () => (draftsQuery.data?.pages ?? []).flatMap((page) => page.data),
    [draftsQuery.data],
  );
  const tabTotal =
    draftsQuery.data?.pages[draftsQuery.data.pages.length - 1]?.meta.pagination.total ?? 0;

  // Lookup map keyed `${triggerRule}|${status}` → true cohort count.
  // Used to pass the honest total to ClusterCard and to compute activeTotal
  // when a trigger filter is active.
  const clusterCountMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of clusterCountsQuery.data ?? []) m.set(`${c.triggerRule}|${c.status}`, c.count);
    return m;
  }, [clusterCountsQuery.data]);

  // Counts come from the dedicated /drafts/counts round-trip; fall back to
  // the active tab's total so the badge for the visible tab is never blank.
  const counts = countsQuery.data ?? {};
  const totalsByTab: Record<QueueTab, number> = useMemo(
    () => ({
      pending:
        typeof counts.pending === 'number'
          ? counts.pending
          : activeTab === 'pending'
            ? tabTotal
            : 0,
      escalated:
        typeof counts.escalated === 'number'
          ? counts.escalated
          : activeTab === 'escalated'
            ? tabTotal
            : 0,
      auto_sent:
        typeof counts.auto_sent === 'number'
          ? counts.auto_sent
          : activeTab === 'auto_sent'
            ? tabTotal
            : 0,
      approved:
        typeof counts.approved === 'number'
          ? counts.approved
          : activeTab === 'approved'
            ? tabTotal
            : 0,
      postponed:
        typeof counts.postponed === 'number'
          ? counts.postponed
          : activeTab === 'postponed'
            ? tabTotal
            : 0,
      skipped:
        typeof counts.skipped === 'number'
          ? counts.skipped
          : activeTab === 'skipped'
            ? tabTotal
            : 0,
    }),
    [counts, activeTab, tabTotal],
  );

  const autoSendEnabled = settingsQuery.data?.autoSendEnabled ?? null;
  const domainVerified =
    emailDomainQuery.data === null ? false : (emailDomainQuery.data?.dkimVerified ?? null);

  // `loading` is reserved for the full-page skeleton — only true on the
  // absolute first visit when nothing is cached. After that, background
  // refetches surface via the per-row spinner or just silently update.
  const loading = projectId !== null && draftsQuery.isPending;
  const isFetching = draftsQuery.isFetching || countsQuery.isFetching;
  const error: string | null =
    projectId === null
      ? 'No active project selected. Go to Projects and select one.'
      : draftsQuery.error instanceof Error
        ? draftsQuery.error.message
        : null;

  const availableTriggers = Array.from(new Set(tabDrafts.map((d) => d.triggerRule))).sort();
  const activeDrafts =
    triggerFilter === null ? tabDrafts : tabDrafts.filter((d) => d.triggerRule === triggerFilter);
  const activeTotal =
    triggerFilter === null
      ? totalsByTab[activeTab]
      : (clusterCountMap.get(`${triggerFilter}|${activeTab}`) ?? activeDrafts.length);
  const pendingCount = totalsByTab.pending;

  // Invalidation callback for cohort/cluster bulk actions. Those components
  // still call the cohort client functions directly (they'll migrate to
  // mutation hooks in a later phase) — this gives them a one-liner to
  // reconcile the queue + counts + benchmarks via TanStack Query rather
  // than the previous setDraftsByTab/setTotalsByTab plumbing.
  const qc = useQueryClient();
  const invalidateQueue = useCallback(() => {
    if (projectId === null) return;
    void qc.invalidateQueries({ queryKey: qk.drafts(projectId) });
    void qc.invalidateQueries({ queryKey: qk.draftCounts(projectId) });
    void qc.invalidateQueries({ queryKey: ['benchmarks', projectId] });
  }, [qc, projectId]);

  // Reset trigger filter when switching tabs (the trigger set differs per tab).
  useEffect(() => {
    setTriggerFilter(null);
  }, [activeTab]);

  // Cold-start only: we render the full-page skeleton when the active
  // tab has never been loaded in this session. TanStack Query keeps
  // separate caches per (projectId, tab), so a tab switch into a
  // previously-loaded tab paints instantly without the skeleton — only
  // the first cold tab on first visit gets the skeleton treatment.
  if (loading && tabDrafts.length === 0) {
    return <QueueSkeleton activeTab={activeTab} />;
  }

  return (
    <div className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-6 md:space-y-8">
      <SectionHead
        eyebrow="Draft queue"
        heading={
          <>
            {pendingCount > 0 ? (
              <>
                {pendingCount} draft{pendingCount !== 1 ? 's' : ''} waiting on <em>your nod</em>
              </>
            ) : (
              <>
                Queue is <em>clear</em>
              </>
            )}
          </>
        }
        sub={
          autoSendEnabled === null
            ? 'Loading auto-pilot status…'
            : autoSendEnabled
              ? "Auto-pilot is on. Drafts that aren't approved or skipped will send at the deadline. Quiet hours respected."
              : "Auto-pilot is off. Drafts won't auto-send — approve or skip each one before its deadline, otherwise it's discarded. Enable auto-send in Settings → Sending."
        }
      />

      {/* Benchmarks panel — surfaced on Queue rather than a separate /analytics
          page so the founder sees performance + draft list together. */}
      <BenchmarksStrip />

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {/* Toolbar — at md+ the tab chips and the trigger-filter dropdown sit
          inline. At <md the trigger-filter collapses to a single "Filter"
          button that opens a bottom sheet with all the options (M2 §5.3).
          The tab chips themselves stay on the toolbar at all viewports —
          they scroll horizontally inside their own pill container on narrow
          widths because the chip row uses overflow-x-auto. */}
      <div className="flex items-center gap-3 flex-wrap">
        {/* Tab chips */}
        <div className="flex gap-1 border-[1.5px] border-charcoal rounded-card bg-cream-warm p-1 overflow-x-auto max-w-full">
          {(Object.keys(TAB_LABELS) as QueueTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setActiveTab(tab);
              }}
              className={[
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[14px] text-[12px] font-medium font-sans transition-colors whitespace-nowrap shrink-0',
                activeTab === tab
                  ? 'bg-charcoal text-cream'
                  : 'text-charcoal-soft hover:text-charcoal hover:bg-cream',
              ].join(' ')}
            >
              {TAB_LABELS[tab]}
              {totalsByTab[tab] > 0 && (
                <span
                  className={[
                    'font-mono text-[10px] leading-none rounded-full px-1.5 py-0.5',
                    activeTab === tab
                      ? 'bg-cream/20 text-cream'
                      : 'bg-line-strong text-charcoal-soft',
                  ].join(' ')}
                >
                  {totalsByTab[tab]}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Inline refresh indicator (founder UX 2026-05-25): pulses
            quietly next to the tab strip while a background fetch is
            in flight, instead of blanking the list. Hidden when no
            fetch is running. */}
        {isFetching && (
          <span
            data-testid="queue-refreshing-indicator"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft"
          >
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-rust animate-pulse" />
            Refreshing…
          </span>
        )}

        <div className="flex-1" />

        {/* Mobile: single "Filter" button → bottom sheet. */}
        <Button
          type="button"
          variant="default"
          size="touch"
          onClick={() => setFilterSheetOpen(true)}
          disabled={availableTriggers.length === 0}
          className="md:hidden"
          aria-label={
            triggerFilter !== null
              ? `Filter applied: ${triggerFilter}. Open filters.`
              : 'Open filters'
          }
        >
          Filter{triggerFilter !== null ? ` · ${triggerFilter}` : ''}
        </Button>

        {/* Desktop: existing trigger-filter dropdown unchanged. */}
        <div className="hidden md:block">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="default" size="sm" disabled={availableTriggers.length === 0}>
                {triggerFilter ?? 'Filter by trigger'} ▾
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {triggerFilter !== null && (
                <DropdownMenuItem onSelect={() => setTriggerFilter(null)}>
                  Clear filter
                </DropdownMenuItem>
              )}
              {availableTriggers.length === 0 ? (
                <DropdownMenuItem disabled>No triggers in this tab</DropdownMenuItem>
              ) : (
                availableTriggers.map((trigger) => (
                  <DropdownMenuItem
                    key={trigger}
                    onSelect={() => setTriggerFilter(trigger)}
                    aria-checked={triggerFilter === trigger}
                  >
                    {trigger}
                  </DropdownMenuItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Mobile filter bottom-sheet — only mounted at <md per the useIsBelow
          gate so the desktop tree stays free of an inactive sheet portal.
          Re-uses the same triggerFilter setter as the desktop dropdown so
          URL-param work and any future analytics on the filter stay in one
          code path. */}
      {isMobile && (
        <Sheet open={filterSheetOpen} onOpenChange={setFilterSheetOpen}>
          <SheetContent side="bottom" snapPoints={[0.6]} aria-label="Filter drafts">
            <SheetHeader>
              <SheetTitle>Filter by trigger</SheetTitle>
              <SheetClose
                aria-label="Close filter sheet"
                className="font-mono text-[11px] uppercase tracking-[0.12em] text-charcoal-soft"
              >
                Close
              </SheetClose>
            </SheetHeader>
            <SheetBody className="px-4 py-4 space-y-2">
              {availableTriggers.length === 0 ? (
                <p className="text-[13px] text-charcoal-soft">No triggers in this tab.</p>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setTriggerFilter(null);
                      setFilterSheetOpen(false);
                    }}
                    aria-pressed={triggerFilter === null}
                    className={[
                      'w-full text-left px-4 py-3 rounded-card border-[1.5px] min-h-11 transition-colors',
                      triggerFilter === null
                        ? 'bg-charcoal text-cream border-charcoal'
                        : 'bg-cream text-charcoal-soft border-charcoal/40 hover:border-charcoal hover:text-charcoal',
                    ].join(' ')}
                  >
                    All triggers
                  </button>
                  {availableTriggers.map((trigger) => (
                    <button
                      key={trigger}
                      type="button"
                      onClick={() => {
                        setTriggerFilter(trigger);
                        setFilterSheetOpen(false);
                      }}
                      aria-pressed={triggerFilter === trigger}
                      className={[
                        'w-full text-left px-4 py-3 rounded-card border-[1.5px] min-h-11 transition-colors',
                        triggerFilter === trigger
                          ? 'bg-charcoal text-cream border-charcoal'
                          : 'bg-cream text-charcoal-soft border-charcoal/40 hover:border-charcoal hover:text-charcoal',
                      ].join(' ')}
                    >
                      {trigger}
                    </button>
                  ))}
                </>
              )}
            </SheetBody>
          </SheetContent>
        </Sheet>
      )}

      {/* Draft list */}
      {activeDrafts.length === 0 && !error && (
        <EmptyCard
          heading={<>No pending drafts.</>}
          description="When drafts arrive in this status they'll appear here."
        />
      )}

      {activeDrafts.length > 0 && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          {groupByCohort(activeDrafts, activeTab).map((group) => {
            if (group.kind === 'cohort') {
              return (
                <CohortCard
                  key={`cohort-${group.cohortDraftId}`}
                  projectId={projectId ?? ''}
                  drafts={group.drafts}
                  domainVerified={domainVerified}
                  onBulkChange={invalidateQueue}
                />
              );
            }
            if (group.kind === 'cluster') {
              const exemplar = group.drafts[0];
              return (
                <ClusterCard
                  key={`cluster-${group.key}`}
                  drafts={group.drafts}
                  tab={activeTab}
                  projectId={projectId ?? ''}
                  domainVerified={domainVerified}
                  cohortTotal={clusterCountMap.get(group.key) ?? group.drafts.length}
                  bulkSelector={
                    activeTab === 'escalated'
                      ? null
                      : { triggerRule: exemplar.triggerRule, status: exemplar.status }
                  }
                  onBulkChange={invalidateQueue}
                  onSingleUpdate={invalidateQueue}
                />
              );
            }
            return (
              <DraftCard
                key={group.draft.id}
                draft={group.draft}
                projectId={projectId ?? ''}
                domainVerified={domainVerified}
              />
            );
          })}
        </div>
      )}

      {(activeTotal > activeDrafts.length || draftsQuery.hasNextPage) && (
        <div className="flex flex-col items-center gap-2 pt-2">
          {activeTotal > activeDrafts.length && (
            <p className="text-xs text-charcoal-soft text-center font-mono">
              Showing {activeDrafts.length} of {activeTotal}
            </p>
          )}
          {draftsQuery.hasNextPage && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void draftsQuery.fetchNextPage()}
              disabled={draftsQuery.isFetchingNextPage}
            >
              {draftsQuery.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
