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
import { Textarea } from '@/components/ui/textarea';
import { SectionHead } from '@/components/ui/section-head';
import { EmptyCard } from '@/components/ui/empty-card';
import { Pill } from '@/components/ui/badge';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const POLL_INTERVAL_MS = 10_000;
const COUNTDOWN_INTERVAL_MS = 1_000;

type DraftStatus = Draft['status'];

type QueueTab = 'pending' | 'auto_sent' | 'approved' | 'skipped';

const TAB_LABELS: Record<QueueTab, string> = {
  pending: 'Pending',
  auto_sent: 'Auto-sent',
  approved: 'Approved',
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

function computeCountdown(deadlineAt: string): string {
  const deadline = DateTime.fromISO(deadlineAt, { zone: 'UTC' });
  const now = DateTime.utc();
  const diff = deadline.diff(now, ['hours', 'minutes', 'seconds']);
  if (diff.as('seconds') <= 0) return 'Sending...';
  const dur = Duration.fromObject({
    hours: Math.floor(diff.hours),
    minutes: Math.floor(diff.minutes),
    seconds: Math.floor(diff.seconds),
  });
  return dur.toFormat('hh:mm:ss');
}

function useCountdown(deadlineAt: string): string {
  const [display, setDisplay] = useState<string>(() => computeCountdown(deadlineAt));
  useEffect(() => {
    const id = setInterval(() => setDisplay(computeCountdown(deadlineAt)), COUNTDOWN_INTERVAL_MS);
    return () => clearInterval(id);
  }, [deadlineAt]);
  return display;
}

// Sub-component: live countdown cell
function Countdown({ deadlineAt }: { deadlineAt: string }) {
  const display = useCountdown(deadlineAt);
  const isSending = display === 'Sending...';
  return (
    <span
      role="status"
      aria-live="polite"
      className={`font-mono tabular-nums text-[13px] font-medium ${isSending ? 'text-rust font-semibold' : 'text-charcoal'}`}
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
          >
            ···
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              void handleApprove();
            }}
            aria-label={`Approve draft ${draft.id}`}
          >
            Approve
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setEditForm({ subject: draft.subject, bodyText: draft.bodyText });
              setEditOpen(true);
            }}
            aria-label={`Edit draft ${draft.id}`}
          >
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setPostponeOpen(true);
            }}
            aria-label={`Postpone draft ${draft.id}`}
          >
            Postpone
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setSkipOpen(true);
            }}
            aria-label={`Skip draft ${draft.id}`}
            className="text-destructive focus:text-destructive"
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
            <Button variant="outline" onClick={() => setEditOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
              variant="primary"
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

function DraftCard({ draft, onUpdate }: { draft: Draft; onUpdate: (d: Draft) => void }) {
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
      </div>
      {/* Footer row */}
      <div className="px-5 pb-3 flex items-center justify-between">
        <Countdown deadlineAt={draft.deadlineAt} />
        <DraftActions draft={draft} onUpdate={onUpdate} />
      </div>
    </div>
  );
}

// ─── Main Queue component ─────────────────────────────────────────────────────

export function Queue() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [activeTab, setActiveTab] = useState<QueueTab>('pending');
  const [, setChatContext] = useChatContext();

  useEffect(() => {
    setChatContext({ kind: 'queue' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);
  const [draftsByTab, setDraftsByTab] = useState<Record<QueueTab, Draft[]>>({
    pending: [],
    auto_sent: [],
    approved: [],
    skipped: [],
  });
  const [totalsByTab, setTotalsByTab] = useState<Record<QueueTab, number>>({
    pending: 0,
    auto_sent: 0,
    approved: 0,
    skipped: 0,
  });
  const [triggerFilter, setTriggerFilter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
    return (
      <div className="py-12 px-8 flex items-center justify-center">
        <p className="text-sm text-charcoal-soft font-mono">Loading drafts…</p>
      </div>
    );
  }

  return (
    <div className="py-12 px-8 lg:px-12 space-y-8">
      <SectionHead
        eyebrow="§ 01 — Draft Queue"
        heading={
          <>
            {pendingCount > 0 ? (
              <>
                {pendingCount} draft{pendingCount !== 1 ? 's' : ''} waiting on <em>your nod.</em>
              </>
            ) : (
              <>
                Queue is <em>clear.</em>
              </>
            )}
          </>
        }
        sub="Auto-pilot is on. Drafts that aren't approved or skipped will send at the deadline. Quiet hours respected."
      />

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {/* Toolbar */}
      <div className="flex items-center gap-3 flex-wrap">
        {/* Tab chips */}
        <div className="flex gap-1 border-[1.5px] border-charcoal rounded-card bg-cream-warm p-1">
          {(Object.keys(TAB_LABELS) as QueueTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setActiveTab(tab);
              }}
              className={[
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[14px] text-[12px] font-medium font-sans transition-colors',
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

      {/* Draft list */}
      {activeDrafts.length === 0 && !error && (
        <EmptyCard
          heading={<>No pending drafts.</>}
          description="When drafts arrive in this status they'll appear here."
        />
      )}

      {activeDrafts.length > 0 && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          {activeDrafts.map((draft) => (
            <DraftCard key={draft.id} draft={draft} onUpdate={handleDraftUpdate} />
          ))}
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
