// Queue route — lists pending drafts with countdown, status chip, and 4 founder actions.
// Full dashboard ships in feature 10; this is the v0 queue view.
// v0 note: error handling uses window.alert as a stand-in for a proper toast system.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { DateTime, Duration } from 'luxon';
import {
  listDrafts,
  approveDraft,
  editDraft,
  postponeDraft,
  skipDraft,
  type Draft,
} from '@/lib/drafts-client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Textarea } from '@/components/ui/textarea';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const POLL_INTERVAL_MS = 10_000;
const COUNTDOWN_INTERVAL_MS = 1_000;

type DraftStatus = Draft['status'];

/**
 * Returns a Tailwind className string for a given DraftStatus.
 * All 8 statuses get a distinct color.
 */
function statusBadgeClass(status: DraftStatus): string {
  switch (status) {
    case 'pending':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'approved':
      return 'bg-green-100 text-green-800 border-green-200';
    case 'edited':
      return 'bg-yellow-100 text-yellow-800 border-yellow-200';
    case 'auto_sent':
      return 'bg-purple-100 text-purple-800 border-purple-200';
    case 'postponed':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'skipped':
      return 'bg-gray-100 text-gray-600 border-gray-200';
    case 'escalated':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'expired':
      return 'bg-red-50 text-red-600 border-red-100';
  }
}

/** Format a deadlineAt ISO string as HH:MM:SS remaining, or "Sending..." if past. */
function useCountdown(deadlineAt: string): string {
  const [display, setDisplay] = useState<string>(() => computeCountdown(deadlineAt));

  useEffect(() => {
    const id = setInterval(() => {
      setDisplay(computeCountdown(deadlineAt));
    }, COUNTDOWN_INTERVAL_MS);
    return () => clearInterval(id);
  }, [deadlineAt]);

  return display;
}

function computeCountdown(deadlineAt: string): string {
  // Use Luxon — never new Date(string)
  const deadline = DateTime.fromISO(deadlineAt, { zone: 'UTC' });
  const now = DateTime.utc();
  const diff = deadline.diff(now, ['hours', 'minutes', 'seconds']);

  if (diff.as('seconds') <= 0) {
    return 'Sending...';
  }

  const dur = Duration.fromObject({
    hours: Math.floor(diff.hours),
    minutes: Math.floor(diff.minutes),
    seconds: Math.floor(diff.seconds),
  });
  return dur.toFormat('hh:mm:ss');
}

// Sub-component: live countdown cell
function Countdown({ deadlineAt }: { deadlineAt: string }) {
  const display = useCountdown(deadlineAt);
  const isSending = display === 'Sending...';
  return (
    <span
      role="status"
      aria-live="polite"
      className={`text-sm font-mono tabular-nums ${isSending ? 'text-red-600 font-semibold' : 'text-gray-600'}`}
    >
      {display}
    </span>
  );
}

// Edit dialog form state
interface EditFormState {
  subject: string;
  bodyText: string;
}

// Sub-component: action menu for a single draft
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
      // v0 stand-in: window.alert for error display (replace with toast in feature 10)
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
            <select
              id={`postpone-hours-${draft.id}`}
              value={postponeHours}
              onChange={(e) => setPostponeHours(Number(e.target.value) as 1 | 2 | 3 | 4 | 8 | 24)}
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              aria-label="Hours to postpone"
            >
              {([1, 2, 3, 4, 8, 24] as const).map((h) => (
                <option key={h} value={h}>
                  {h} hour{h !== 1 ? 's' : ''}
                </option>
              ))}
            </select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPostponeOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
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
          <p className="text-sm text-muted-foreground py-2">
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

export function Queue() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function fetchDrafts(id: string) {
    try {
      const result = await listDrafts(id, { status: 'pending', limit: 50 });
      setDrafts(result.data);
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

    void fetchDrafts(projectId);

    pollingRef.current = setInterval(() => {
      void fetchDrafts(projectId);
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollingRef.current !== null) {
        clearInterval(pollingRef.current);
      }
    };
  }, [projectId]);

  function handleDraftUpdate(updated: Draft) {
    setDrafts((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4 flex items-center justify-center">
        <p className="text-sm text-gray-500">Loading drafts…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">Draft Queue</h1>
            <p className="mt-1 text-sm text-gray-500">
              Pending drafts ready for review. Refreshes every 10 seconds.
            </p>
          </div>
          <Link to="/projects/replies" className="shrink-0 text-sm text-blue-600 underline">
            Replies
          </Link>
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        {!error && drafts.length === 0 && (
          <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center">
            <p className="text-gray-500">No pending drafts.</p>
          </div>
        )}

        <ul className="space-y-4">
          {drafts.map((draft) => (
            <li key={draft.id}>
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-4">
                    <CardTitle className="text-base leading-snug">{draft.subject}</CardTitle>
                    <Badge className={statusBadgeClass(draft.status)}>{draft.status}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="pt-0 pb-2">
                  <p className="text-sm text-gray-600 line-clamp-3">
                    {draft.bodyText.slice(0, 200)}
                    {draft.bodyText.length > 200 ? '…' : ''}
                  </p>
                </CardContent>
                <CardFooter className="flex items-center justify-between pt-0">
                  <Countdown deadlineAt={draft.deadlineAt} />
                  <DraftActions draft={draft} onUpdate={handleDraftUpdate} />
                </CardFooter>
              </Card>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
