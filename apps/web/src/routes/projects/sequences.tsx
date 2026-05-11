/**
 * Sequences route — /projects/sequences
 *
 * Table: name, status badge, step count, enrollments, last activity (Luxon relative).
 * Row click → side panel with SequenceStepList.
 * Pause/Resume → AlertDialog confirm → POST /pause | /resume.
 * "New sequence" button → 3-step wizard (audience → templates → review delays).
 * 30s polling for enrollment counts.
 */
import { useEffect, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import {
  listSequences,
  getSequence,
  createSequence,
  pauseSequence,
  resumeSequence,
  type Sequence,
  type CreateSequenceBody,
  type CreateSequenceStepBody,
} from '@/lib/api/sequences';
import { listAudiences, type Audience } from '@/lib/api/audiences';
import { listTemplates, type TemplateListItem } from '@/lib/api/templates';
import { SequenceStepList } from '@/components/sequence-step-list';
import { Pill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SectionHead } from '@/components/ui/section-head';
import { EmptyCard } from '@/components/ui/empty-card';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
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
  SheetTitle,
  SheetBody,
  SheetFooter,
  SheetClose,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const POLL_INTERVAL_MS = 30_000;

// ── Helpers ───────────────────────────────────────────────────────────────────

function statusVariant(status: Sequence['status']): 'approved' | 'pending' | 'skipped' {
  switch (status) {
    case 'active':
      return 'approved';
    case 'paused':
      return 'pending';
    case 'draft':
    default:
      return 'skipped';
  }
}

function formatRelative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = DateTime.fromISO(iso, { zone: 'utc' });
  const diffMin = Math.round(DateTime.utc().diff(dt, 'minutes').minutes);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return `${Math.round(diffH / 24)}d ago`;
}

// ── Wizard ────────────────────────────────────────────────────────────────────

type WizardStep = 'audience' | 'templates' | 'review';

interface WizardState {
  name: string;
  audienceId: string | undefined;
  selectedTemplates: TemplateListItem[];
  steps: CreateSequenceStepBody[];
}

interface WizardProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  audiences: Audience[];
  onCreated: (seq: Sequence) => void;
}

function NewSequenceWizard({ open, onClose, projectId, audiences, onCreated }: WizardProps) {
  const [step, setStep] = useState<WizardStep>('audience');
  const [templates, setTemplates] = useState<TemplateListItem[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [state, setState] = useState<WizardState>({
    name: '',
    audienceId: undefined,
    selectedTemplates: [],
    steps: [],
  });

  useEffect(() => {
    if (!open) return;
    // Reset on open
    setStep('audience');
    setState({ name: '', audienceId: undefined, selectedTemplates: [], steps: [] });
    setSaveError(null);
  }, [open]);

  useEffect(() => {
    if (step === 'templates' && templates.length === 0) {
      setTemplatesLoading(true);
      void listTemplates(projectId)
        .then((res) => setTemplates(res.data))
        .catch(() => {
          /* non-fatal */
        })
        .finally(() => setTemplatesLoading(false));
    }
  }, [step, projectId, templates.length]);

  function toggleTemplate(tpl: TemplateListItem) {
    setState((prev) => {
      const exists = prev.selectedTemplates.some((t) => t.id === tpl.id);
      if (exists) {
        return {
          ...prev,
          selectedTemplates: prev.selectedTemplates.filter((t) => t.id !== tpl.id),
          steps: prev.steps.filter((s) => s.templateId !== tpl.id),
        };
      }
      return {
        ...prev,
        selectedTemplates: [...prev.selectedTemplates, tpl],
        steps: [...prev.steps, { templateId: tpl.id, delayHours: 24 }],
      };
    });
  }

  function updateDelay(templateId: string, delayHours: number) {
    setState((prev) => ({
      ...prev,
      steps: prev.steps.map((s) => (s.templateId === templateId ? { ...s, delayHours } : s)),
    }));
  }

  async function handleCreate() {
    if (!state.name.trim()) {
      setSaveError('Sequence name is required.');
      return;
    }
    if (state.steps.length === 0) {
      setSaveError('Add at least one step.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const body: CreateSequenceBody = {
        name: state.name.trim(),
        audienceId: state.audienceId,
        steps: state.steps,
      };
      const seq = await createSequence(projectId, body);
      onCreated(seq);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to create sequence');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="max-w-lg bg-cream border-[1.5px] border-charcoal">
        <DialogHeader>
          <DialogTitle className="text-[16px] font-semibold text-charcoal">
            New Sequence
            <span className="ml-2 font-mono text-[11px] text-charcoal-soft font-normal">
              Step {step === 'audience' ? 1 : step === 'templates' ? 2 : 3} of 3
            </span>
          </DialogTitle>
          <DialogDescription className="text-[12px] text-charcoal-soft">
            {step === 'audience' && 'Name your sequence and optionally link an audience.'}
            {step === 'templates' && 'Pick one or more templates for the sequence steps.'}
            {step === 'review' && 'Review step delays before creating.'}
          </DialogDescription>
        </DialogHeader>

        {/* Step 1: Audience */}
        {step === 'audience' && (
          <div className="space-y-4 py-2">
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft mb-1">
                Sequence name *
              </label>
              <Input
                type="text"
                value={state.name}
                onChange={(e) => setState((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Onboarding drip"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft mb-1">
                Audience (optional)
              </label>
              <Select
                value={state.audienceId ?? '__none__'}
                onValueChange={(value) =>
                  setState((prev) => ({
                    ...prev,
                    audienceId: value === '__none__' ? undefined : value,
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">— No audience (manual enrollment only) —</SelectItem>
                  {audiences.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                      {a.cachedCount != null ? ` (${a.cachedCount.toLocaleString()})` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {/* Step 2: Templates */}
        {step === 'templates' && (
          <div className="space-y-2 py-2 max-h-64 overflow-y-auto">
            {templatesLoading && (
              <p className="text-sm text-charcoal-soft font-mono">Loading templates…</p>
            )}
            {!templatesLoading && templates.length === 0 && (
              <p className="text-sm text-charcoal-soft italic">No active templates found.</p>
            )}
            {templates.map((tpl) => {
              const selected = state.selectedTemplates.some((t) => t.id === tpl.id);
              return (
                <label
                  key={tpl.id}
                  className="flex items-center gap-3 px-3 py-2 rounded-card border-[1.5px] cursor-pointer transition-colors border-charcoal/30 hover:border-charcoal bg-cream"
                >
                  <Checkbox checked={selected} onCheckedChange={() => toggleTemplate(tpl)} />
                  <span className="text-sm text-charcoal font-medium">{tpl.name}</span>
                </label>
              );
            })}
          </div>
        )}

        {/* Step 3: Review delays */}
        {step === 'review' && (
          <div className="space-y-3 py-2">
            {state.steps.map((s, i) => {
              const tpl = state.selectedTemplates.find((t) => t.id === s.templateId);
              return (
                <div
                  key={s.templateId}
                  className="flex items-center gap-3 p-3 border-[1.5px] border-line rounded-card bg-cream-warm"
                >
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-charcoal text-cream text-[11px] font-mono font-bold flex-none">
                    {i + 1}
                  </span>
                  <span className="flex-1 text-sm font-medium text-charcoal truncate">
                    {tpl?.name ?? s.templateId.slice(0, 8) + '…'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <label className="text-[11px] text-charcoal-soft font-mono">delay (h)</label>
                    <Input
                      type="number"
                      min={0}
                      value={s.delayHours}
                      onChange={(e) => updateDelay(s.templateId, Number(e.target.value))}
                      className="h-8 w-16 px-2 py-1 text-right"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {saveError && (
          <p className="text-xs text-rust" role="alert">
            {saveError}
          </p>
        )}

        <DialogFooter>
          {step !== 'audience' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStep(step === 'review' ? 'templates' : 'audience')}
            >
              Back
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          {step !== 'review' ? (
            <Button
              variant="primary"
              size="sm"
              disabled={step === 'audience' && !state.name.trim()}
              onClick={() => {
                if (step === 'audience') setStep('templates');
                else setStep('review');
              }}
            >
              Next
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              disabled={saving}
              onClick={() => {
                void handleCreate();
              }}
            >
              {saving ? 'Creating…' : 'Create sequence'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Confirm dialog ────────────────────────────────────────────────────────────

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
}

function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  onConfirm,
  onCancel,
  loading,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onCancel();
      }}
    >
      <DialogContent className="max-w-sm bg-cream border-[1.5px] border-charcoal">
        <DialogHeader>
          <DialogTitle className="text-[15px] text-charcoal">{title}</DialogTitle>
          <DialogDescription className="text-[13px] text-charcoal-soft">
            {description}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={onConfirm} disabled={loading}>
            {loading ? 'Working…' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Skeleton ──────────────────────────────────────────────────────────────────
// Matches the loaded sequences table: 6-column grid (name 1fr / 100px status /
// 60px steps / 80px enrolled / 120px last activity / 120px actions).

function SequencesTableSkeleton() {
  return (
    <div
      className="border-[1.5px] border-charcoal rounded-card overflow-hidden"
      aria-busy="true"
      aria-label="Loading sequences"
    >
      <div
        className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal"
        style={{ gridTemplateColumns: '1fr 100px 60px 80px 120px 120px' }}
      >
        <Skeleton className="h-[10px] w-12" />
        <Skeleton className="h-[10px] w-14" />
        <Skeleton className="h-[10px] w-10" />
        <Skeleton className="h-[10px] w-14" />
        <Skeleton className="h-[10px] w-20" />
        <span />
      </div>
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="grid px-5 py-3.5 items-center border-b-[1.5px] border-line last:border-b-0"
          style={{ gridTemplateColumns: '1fr 100px 60px 80px 120px 120px' }}
        >
          <Skeleton className="h-[14px] w-3/4" />
          <Skeleton className="h-[22px] w-20 rounded-pill" />
          <Skeleton className="h-[14px] w-6" />
          <Skeleton className="h-[14px] w-10" />
          <Skeleton className="h-[12px] w-16" />
          <div className="flex items-center justify-end">
            <Skeleton className="h-8 w-16 rounded-pill" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function Sequences() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [sequences, setSequences] = useState<Sequence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [audiences, setAudiences] = useState<Audience[]>([]);

  // Side panel
  const [selectedSeq, setSelectedSeq] = useState<Sequence | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelLoading, setPanelLoading] = useState(false);

  // Pause/resume confirm dialogs
  const [confirmAction, setConfirmAction] = useState<{
    type: 'pause' | 'resume';
    seq: Sequence;
  } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // New sequence wizard
  const [wizardOpen, setWizardOpen] = useState(false);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function fetchSequences(id: string) {
    try {
      const rows = await listSequences(id);
      setSequences(rows);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sequences');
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

    void fetchSequences(projectId);
    void listAudiences(projectId)
      .then(setAudiences)
      .catch(() => {
        /* non-fatal */
      });

    // 30s polling
    pollRef.current = setInterval(() => {
      void fetchSequences(projectId);
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [projectId]);

  async function handleRowClick(seq: Sequence) {
    setPanelOpen(true);
    setPanelLoading(true);
    setSelectedSeq(seq);
    try {
      if (!projectId) return;
      const full = await getSequence(projectId, seq.id);
      setSelectedSeq(full);
    } catch {
      // use existing seq with whatever steps we have
    } finally {
      setPanelLoading(false);
    }
  }

  async function handleConfirmAction() {
    if (!confirmAction || !projectId) return;
    setActionLoading(true);
    setActionError(null);
    try {
      if (confirmAction.type === 'pause') {
        await pauseSequence(projectId, confirmAction.seq.id);
      } else {
        await resumeSequence(projectId, confirmAction.seq.id);
      }
      // Refresh list
      const newStatus: Sequence['status'] = confirmAction.type === 'pause' ? 'paused' : 'active';
      setSequences((prev) =>
        prev.map((s) => (s.id === confirmAction.seq.id ? { ...s, status: newStatus } : s)),
      );
      if (selectedSeq?.id === confirmAction.seq.id) {
        setSelectedSeq((prev) => (prev ? { ...prev, status: newStatus } : prev));
      }
      setConfirmAction(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setActionLoading(false);
    }
  }

  function handleCreated(seq: Sequence) {
    setSequences((prev) => [seq, ...prev]);
  }

  return (
    <div className="py-12 px-8 lg:px-12 space-y-8">
      <div className="flex items-end justify-between">
        <SectionHead
          eyebrow="§ 06 — Sequences"
          heading={
            <>
              {sequences.length > 0 ? (
                <>
                  {sequences.length} sequence{sequences.length !== 1 ? 's' : ''}{' '}
                  <em>configured.</em>
                </>
              ) : (
                <>
                  No sequences <em>yet.</em>
                </>
              )}
            </>
          }
          sub="Multi-step drip sequences for saved audiences."
        />
        <Button variant="primary" onClick={() => setWizardOpen(true)} className="shrink-0">
          + New sequence
        </Button>
      </div>

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {loading && <SequencesTableSkeleton />}

      {!loading && !error && sequences.length === 0 && (
        <EmptyCard
          heading={<>No sequences found.</>}
          description="Create your first sequence to start enrolling users in drip campaigns."
          cta={
            <Button variant="primary" onClick={() => setWizardOpen(true)}>
              New sequence
            </Button>
          }
        />
      )}

      {sequences.length > 0 && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          {/* Header row */}
          <div
            className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
            style={{ gridTemplateColumns: '1fr 100px 60px 80px 120px 120px' }}
          >
            <span>Name</span>
            <span>Status</span>
            <span>Steps</span>
            <span>Enrolled</span>
            <span>Last activity</span>
            <span />
          </div>

          {sequences.map((seq, i) => (
            <div
              key={seq.id}
              className={[
                'grid px-5 py-3.5 items-center hover:bg-cream transition-colors cursor-pointer',
                i < sequences.length - 1 ? 'border-b-[1.5px] border-line' : '',
              ].join(' ')}
              style={{ gridTemplateColumns: '1fr 100px 60px 80px 120px 120px' }}
              onClick={() => {
                void handleRowClick(seq);
              }}
              role="button"
              tabIndex={0}
              aria-label={`View details for sequence ${seq.name}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') void handleRowClick(seq);
              }}
            >
              {/* Name */}
              <div className="min-w-0">
                <p className="font-medium text-[14px] text-charcoal truncate">{seq.name}</p>
              </div>

              {/* Status badge */}
              <div>
                <Pill variant={statusVariant(seq.status)}>{seq.status}</Pill>
              </div>

              {/* Step count */}
              <div className="font-mono text-[13px] text-charcoal">{seq.steps.length}</div>

              {/* Enrollment count */}
              <div className="font-mono text-[13px] text-charcoal">
                {seq.enrollmentCount != null ? seq.enrollmentCount.toLocaleString() : '—'}
              </div>

              {/* Last activity */}
              <div className="font-mono text-[12px] text-charcoal-soft">
                {formatRelative(seq.lastActivityAt)}
              </div>

              {/* Pause / Resume actions */}
              <div
                className="flex items-center justify-end gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                {seq.status === 'active' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmAction({ type: 'pause', seq })}
                    aria-label={`Pause sequence ${seq.name}`}
                  >
                    Pause
                  </Button>
                )}
                {seq.status === 'paused' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmAction({ type: 'resume', seq })}
                    aria-label={`Resume sequence ${seq.name}`}
                  >
                    Resume
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {actionError && (
        <p className="text-sm text-rust" role="alert">
          {actionError}
        </p>
      )}

      {/* Side panel */}
      <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{selectedSeq?.name ?? 'Sequence'}</SheetTitle>
            <SheetClose asChild>
              <button
                type="button"
                className="font-mono text-[12px] text-charcoal-soft hover:text-charcoal"
                aria-label="Close panel"
              >
                ✕
              </button>
            </SheetClose>
          </SheetHeader>
          <SheetBody className="px-5 py-5 space-y-5">
            {panelLoading && <p className="text-sm text-charcoal-soft font-mono">Loading…</p>}
            {selectedSeq && !panelLoading && (
              <>
                <div className="flex items-center gap-3">
                  <Pill variant={statusVariant(selectedSeq.status)}>{selectedSeq.status}</Pill>
                  {selectedSeq.enrollmentCount != null && (
                    <span className="text-[12px] font-mono text-charcoal-soft">
                      {selectedSeq.enrollmentCount.toLocaleString()} enrolled
                    </span>
                  )}
                </div>

                <div>
                  <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft mb-3">
                    Steps
                  </p>
                  <SequenceStepList steps={selectedSeq.steps} />
                </div>

                <div className="flex gap-2 pt-2">
                  {selectedSeq.status === 'active' && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmAction({ type: 'pause', seq: selectedSeq })}
                    >
                      Pause sequence
                    </Button>
                  )}
                  {selectedSeq.status === 'paused' && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmAction({ type: 'resume', seq: selectedSeq })}
                    >
                      Resume sequence
                    </Button>
                  )}
                </div>
              </>
            )}
          </SheetBody>
          <SheetFooter />
        </SheetContent>
      </Sheet>

      {/* Pause confirm */}
      {confirmAction && (
        <ConfirmDialog
          open={!!confirmAction}
          title={
            confirmAction.type === 'pause'
              ? `Pause "${confirmAction.seq.name}"?`
              : `Resume "${confirmAction.seq.name}"?`
          }
          description={
            confirmAction.type === 'pause'
              ? 'All active enrollments will be paused. No emails will send until you resume.'
              : 'All paused enrollments will resume from their current step.'
          }
          confirmLabel={confirmAction.type === 'pause' ? 'Pause' : 'Resume'}
          onConfirm={() => {
            void handleConfirmAction();
          }}
          onCancel={() => setConfirmAction(null)}
          loading={actionLoading}
        />
      )}

      {/* New sequence wizard */}
      <NewSequenceWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        projectId={projectId ?? ''}
        audiences={audiences}
        onCreated={handleCreated}
      />
    </div>
  );
}
