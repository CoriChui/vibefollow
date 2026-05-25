// Queue route — mid-century redesign. Data hooks are byte-identical to previous impl.
// Existing polling, countdowns, mutations (approve/edit/postpone/skip) unchanged.
import { useEffect, useRef, useState } from 'react';
import { useChatContext } from '@/lib/chat-context';
import { DateTime, Duration } from 'luxon';
import {
  listDrafts,
  approveDraft,
  editDraft,
  postponeDraft,
  skipDraft,
  type Draft,
} from '@/lib/drafts-client';
import { getSettings } from '@/lib/settings-client';
import { get as getEmailDomain } from '@/lib/email-domain-client';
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
import { useIsBelow } from '@/lib/viewport';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const POLL_INTERVAL_MS = 10_000;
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
 * Groups a flat list of drafts into a stable ordering of cohort-cards and
 * loose per-recipient cards. Drafts sharing a `cohortDraftId` collapse into
 * one `CohortGroup`; drafts without one stay as `SingleGroup`. The first
 * occurrence of a draft determines the group's position so the order in the
 * queue is deterministic and matches the upstream `createdAt asc` sort.
 */
type DraftGroup =
  | { kind: 'cohort'; cohortDraftId: string; drafts: Draft[] }
  | { kind: 'single'; draft: Draft };

function groupByCohort(drafts: Draft[]): DraftGroup[] {
  const groups: DraftGroup[] = [];
  const cohortIndex = new Map<string, number>();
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
    } else {
      groups.push({ kind: 'single', draft: d });
    }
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

function DraftActions({ draft, onUpdate }: { draft: Draft; onUpdate: (updated: Draft) => void }) {
  const [approveOpen, setApproveOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const [skipOpen, setSkipOpen] = useState(false);
  const [editForm, setEditForm] = useState<EditFormState>({
    subject: draft.subject,
    bodyText: draft.bodyText,
  });
  const [postponeHours, setPostponeHours] = useState<1 | 2 | 3 | 4 | 8 | 24>(1);
  const [loading, setLoading] = useState(false);

  async function handleApprove() {
    setLoading(true);
    try {
      const updated = await approveDraft(draft.id);
      onUpdate(updated);
      setApproveOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to approve draft');
    } finally {
      setLoading(false);
    }
  }

  async function handleEditSubmit() {
    setLoading(true);
    try {
      const updated = await editDraft(draft.id, {
        subject: editForm.subject,
        bodyText: editForm.bodyText,
      });
      onUpdate(updated);
      setEditOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to edit draft');
    } finally {
      setLoading(false);
    }
  }

  async function handlePostponeSubmit() {
    setLoading(true);
    try {
      const updated = await postponeDraft(draft.id, postponeHours);
      onUpdate(updated);
      setPostponeOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to postpone draft');
    } finally {
      setLoading(false);
    }
  }

  async function handleSkipConfirm() {
    setLoading(true);
    try {
      const updated = await skipDraft(draft.id);
      onUpdate(updated);
      setSkipOpen(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Failed to skip draft');
    } finally {
      setLoading(false);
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
  onUpdate,
  domainVerified,
}: {
  draft: Draft;
  onUpdate: (d: Draft) => void;
  domainVerified?: boolean | null;
}) {
  const reply = draft.latestReply ?? null;
  return (
    <div className="border-b-[1.5px] border-line last:border-b-0 bg-paper hover:bg-cream transition-colors">
      {/* Top row */}
      <div className="px-5 py-4 space-y-1">
        <div className="flex items-start justify-between gap-4">
          <p className="font-serif text-[15px] font-medium text-charcoal leading-snug [font-variation-settings:'opsz'_14,'SOFT'_30] flex-1 min-w-0 truncate">
            {draft.subject}
          </p>
          <Pill variant={statusPillVariant(draft.status)} className="shrink-0">
            {statusLabel(draft.status)}
          </Pill>
        </div>
        <p className="text-[13px] text-charcoal-soft line-clamp-2">
          {draft.bodyText.slice(0, 200)}
          {draft.bodyText.length > 200 ? '…' : ''}
        </p>
        {/* Escalation rationale — surfaced inline on the "Needs review"
            tab so the founder can decide approve / edit / skip without
            opening the row. `escalationReason` is the AI's own one-line
            explanation of why it flagged this draft (low confidence,
            cancelled user, missing KB topic, etc.). */}
        {draft.status === 'escalated' && draft.escalationReason && (
          <div
            className="mt-2 rounded border-l-[3px] border-l-mustard bg-mustard/10 px-3 py-1.5 text-[12px] text-charcoal"
            data-testid={`draft-escalation-${draft.id}`}
          >
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-mustard mr-2">
              AI flagged
            </span>
            {draft.escalationReason}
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
      </div>
      {/* Footer row */}
      <div className="px-5 pb-3 flex items-center justify-between">
        <Countdown draft={draft} domainVerified={domainVerified ?? null} />
        <DraftActions draft={draft} onUpdate={onUpdate} />
      </div>
    </div>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded layout: SectionHead (eyebrow + heading + sub), benchmarks
// strip card, tab toolbar, and a list of draft rows. Dimensions match the real
// components so the chrome doesn't shift when data lands.

function QueueDraftRowSkeleton() {
  return (
    <div className="border-b-[1.5px] border-line last:border-b-0 bg-paper">
      <div className="px-5 py-4 space-y-1">
        <div className="flex items-start justify-between gap-4">
          <Skeleton className="h-[18px] w-3/5" />
          <Skeleton className="h-[22px] w-16 rounded-pill" />
        </div>
        <Skeleton className="h-[14px] w-full mt-1.5" />
        <Skeleton className="h-[14px] w-4/5" />
      </div>
      <div className="px-5 pb-3 flex items-center justify-between">
        <Skeleton className="h-[14px] w-20" />
        <Skeleton className="h-8 w-9 rounded-pill" />
      </div>
    </div>
  );
}

function QueueSkeleton() {
  return (
    <div
      className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-6 md:space-y-8"
      aria-busy="true"
      aria-label="Loading drafts"
    >
      {/* SectionHead skeleton — eyebrow + 44px heading + sub right-aligned */}
      <div className="flex items-end justify-between gap-8 mb-12">
        <div className="space-y-3">
          <Skeleton className="h-[12px] w-44" />
          <Skeleton className="h-[44px] w-[420px] max-w-full" />
        </div>
        <div className="space-y-1.5 max-w-[380px] w-full">
          <Skeleton className="h-[15px] w-full ml-auto" />
          <Skeleton className="h-[15px] w-3/4 ml-auto" />
        </div>
      </div>

      {/* Benchmarks strip card placeholder */}
      <div className="rounded-card border-[1.5px] border-charcoal bg-paper p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Skeleton className="h-[10px] w-24" />
            <Skeleton className="h-[18px] w-40" />
          </div>
          <Skeleton className="h-8 w-44 rounded-pill" />
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex-1 min-w-[120px] space-y-1.5">
              <Skeleton className="h-[10px] w-16" />
              <Skeleton className="h-[28px] w-20" />
              <Skeleton className="h-[11px] w-24" />
            </div>
          ))}
        </div>
      </div>

      {/* Toolbar — tab chip row + filter button */}
      <div className="flex items-center gap-3 flex-wrap">
        <Skeleton className="h-10 w-[460px] max-w-full rounded-card" />
        <div className="flex-1" />
        <Skeleton className="h-8 w-40 rounded-pill" />
      </div>

      {/* Draft list */}
      <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <QueueDraftRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

// ─── Main Queue component ─────────────────────────────────────────────────────

export function Queue() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [activeTab, setActiveTab] = useState<QueueTab>('pending');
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
  const [draftsByTab, setDraftsByTab] = useState<Record<QueueTab, Draft[]>>({
    pending: [],
    escalated: [],
    auto_sent: [],
    approved: [],
    postponed: [],
    skipped: [],
  });
  const [totalsByTab, setTotalsByTab] = useState<Record<QueueTab, number>>({
    pending: 0,
    escalated: 0,
    auto_sent: 0,
    approved: 0,
    postponed: 0,
    skipped: 0,
  });
  const [triggerFilter, setTriggerFilter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Project autosend state — drives the queue's status banner. Without this,
  // the banner hardcoded "Auto-pilot is on" regardless of the toggle on
  // Settings → Sending, leading founders to think pending drafts would
  // auto-send when they wouldn't.
  const [autoSendEnabled, setAutoSendEnabled] = useState<boolean | null>(null);
  // Domain DKIM state — drives the past-deadline label on each draft row.
  // `null` means "still loading"; the countdown treats null as conservatively
  // verified so the label doesn't flash "Awaiting domain verification" on
  // mount before the fetch resolves.
  const [domainVerified, setDomainVerified] = useState<boolean | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function fetchDrafts(id: string, tab: QueueTab) {
    try {
      const statusParam = tab === 'auto_sent' ? 'auto_sent' : tab;
      const result = await listDrafts(id, { status: statusParam, limit: 50 });
      setDraftsByTab((prev) => ({ ...prev, [tab]: result.data }));
      setTotalsByTab((prev) => ({ ...prev, [tab]: result.meta.pagination.total }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load drafts');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected. Go to Projects and select one.');
      return;
    }

    void fetchDrafts(projectId, activeTab);
    void getSettings(projectId)
      .then((s) => setAutoSendEnabled(s.autoSendEnabled))
      .catch(() => {
        // Non-fatal: leave the banner in its conservative "loading" state.
      });
    void getEmailDomain(projectId)
      .then((d) => setDomainVerified(d?.dkimVerified ?? false))
      .catch(() => {
        // No domain registered yet → conservatively unverified so the
        // past-deadline label reflects the actual blocker.
        setDomainVerified(false);
      });

    pollingRef.current = setInterval(() => {
      void fetchDrafts(projectId, activeTab);
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollingRef.current !== null) clearInterval(pollingRef.current);
    };
  }, [projectId, activeTab]); // fetchDrafts is defined inline; deps are correct

  function handleDraftUpdate(updated: Draft) {
    setDraftsByTab((prev) => {
      const next = { ...prev };
      (Object.keys(next) as QueueTab[]).forEach((tab) => {
        next[tab] = next[tab].map((d) => (d.id === updated.id ? updated : d));
      });
      return next;
    });
  }

  const tabDrafts = draftsByTab[activeTab];
  const availableTriggers = Array.from(new Set(tabDrafts.map((d) => d.triggerRule))).sort();
  const activeDrafts =
    triggerFilter === null ? tabDrafts : tabDrafts.filter((d) => d.triggerRule === triggerFilter);
  const activeTotal = triggerFilter === null ? totalsByTab[activeTab] : activeDrafts.length;
  const pendingCount = totalsByTab.pending;

  // Reset trigger filter when switching tabs (the trigger set differs per tab).
  useEffect(() => {
    setTriggerFilter(null);
  }, [activeTab]);

  if (loading) {
    return <QueueSkeleton />;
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
          {groupByCohort(activeDrafts).map((group) =>
            group.kind === 'cohort' ? (
              <CohortCard
                key={`cohort-${group.cohortDraftId}`}
                projectId={projectId ?? ''}
                drafts={group.drafts}
                domainVerified={domainVerified}
                onBulkChange={() => {
                  if (projectId) void fetchDrafts(projectId, activeTab);
                }}
              />
            ) : (
              <DraftCard
                key={group.draft.id}
                draft={group.draft}
                onUpdate={handleDraftUpdate}
                domainVerified={domainVerified}
              />
            ),
          )}
        </div>
      )}

      {activeTotal > activeDrafts.length && (
        <p className="text-xs text-charcoal-soft text-center font-mono">
          Showing {activeDrafts.length} of {activeTotal}
        </p>
      )}
    </div>
  );
}
