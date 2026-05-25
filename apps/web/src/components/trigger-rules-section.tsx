/**
 * TriggerRulesSection
 *
 * Settings section listing all TriggerRuleConfig rows for the active project.
 *
 * Columns per row:
 *   kind | name | enabled toggle | priority | predicate preview | audienceSize | templateId | updatedAt
 *
 * Actions:
 *   - Standard rules: toggle only (no delete).
 *   - Custom rules: toggle + delete + "Refresh audience" (POST dry-run).
 *
 * Clone history:
 *   Each row with cloneHistory shows a sub-list of derived rules.
 *
 * Date rendering uses Luxon (never new Date(string)).
 */

import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { TRIGGER_RULE_DESCRIPTIONS, type TriggerRuleKind } from '@ai-revenue-manager/shared';
import {
  listTriggerRules,
  patchTriggerRule,
  deleteTriggerRule,
  dryRunTriggerRule,
  type TriggerRule,
} from '@/lib/trigger-rules-client';
import { ReceivedEventsPanel } from '@/components/received-events-panel';
import {
  listSequences,
  getSequence,
  createSequence,
  deleteSequence,
  pauseSequence,
  activateSequence,
  type Sequence,
  type SequenceDetail,
} from '@/lib/sequences-client';
import { Input } from '@/components/ui/input';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatIso(iso: string | null): string {
  if (!iso) return '—';
  return DateTime.fromISO(iso, { zone: 'utc' }).toFormat('yyyy-MM-dd HH:mm') + ' UTC';
}

function kindLabel(kind: string): string {
  return kind.replace(/_/g, ' ');
}

// ── Sub-components ────────────────────────────────────────────────────────────

interface CloneHistoryRowProps {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  priority: number;
  createdAt: string;
}

function CloneHistoryRow({ id, name, kind, enabled, priority, createdAt }: CloneHistoryRowProps) {
  return (
    <div
      key={id}
      className="flex items-center gap-4 px-4 py-2 text-[12px] font-mono bg-cream-warm/60 border-t border-line"
    >
      <span className="text-charcoal-soft">↳</span>
      <span className="text-charcoal truncate max-w-[180px]" title={name}>
        {name}
      </span>
      <span className="text-charcoal-soft">{kindLabel(kind)}</span>
      <span className={enabled ? 'text-teal-deep' : 'text-charcoal-soft'}>
        {enabled ? 'enabled' : 'disabled'}
      </span>
      <span className="text-charcoal-soft">p={priority}</span>
      <span className="text-charcoal-soft">{formatIso(createdAt)}</span>
    </div>
  );
}

interface TriggerRuleRowProps {
  rule: TriggerRule;
  projectId: string;
  attachedSequence: Sequence | null;
  showAdvanced: boolean;
  onUpdate: (updated: TriggerRule) => void;
  onDelete: (id: string) => void;
  onSequenceCreated: (seq: Sequence) => void;
  onSequenceDeleted: (sequenceId: string) => void;
  onSequenceStatusChanged: (seq: Sequence) => void;
}

// ── Sequence panel (per rule) ────────────────────────────────────────────────

interface RuleSequencePanelProps {
  projectId: string;
  ruleConfigId: string;
  ruleName: string;
  attached: Sequence | null;
  onCreated: (seq: Sequence) => void;
  onDeleted: (sequenceId: string) => void;
  onStatusChanged: (seq: Sequence) => void;
}

function RuleSequencePanel({
  projectId,
  ruleConfigId,
  ruleName,
  attached,
  onCreated,
  onDeleted,
  onStatusChanged,
}: RuleSequencePanelProps) {
  const [stepCount, setStepCount] = useState(2);
  const [delayHours, setDelayHours] = useState(48);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<SequenceDetail | null>(null);

  // When a sequence is attached, fetch its steps + enrolment counts for the
  // read-only view. Refetch when `attached.status` changes (after pause/resume).
  useEffect(() => {
    if (!attached) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    void getSequence(projectId, attached.id)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {
        // Non-fatal: leave detail null; user can still revert.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, attached]);

  async function handleStatusToggle() {
    if (!attached) return;
    setError(null);
    setStatusBusy(true);
    const targetActive = attached.status !== 'active';
    try {
      if (targetActive) {
        await activateSequence(projectId, attached.id);
      } else {
        await pauseSequence(projectId, attached.id);
      }
      onStatusChanged({
        ...attached,
        status: targetActive ? 'active' : 'paused',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change sequence status');
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleCreate() {
    setError(null);
    if (stepCount < 1 || stepCount > 6) {
      setError('Step count must be between 1 and 6.');
      return;
    }
    if (delayHours < 1 || delayHours > 168) {
      setError('Delay between steps must be between 1 and 168 hours.');
      return;
    }
    setSubmitting(true);
    try {
      // Step 0 fires immediately (delay=0); subsequent steps every `delayHours`.
      const steps = Array.from({ length: stepCount }, (_, i) => ({
        delayHours: i === 0 ? 0 : delayHours,
      }));
      const created = await createSequence(projectId, {
        name: `${ruleName} sequence`,
        triggerRuleConfigId: ruleConfigId,
        steps,
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create sequence');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!attached) return;
    if (
      !window.confirm(
        `Revert "${ruleName}" to single-shot? This deletes the sequence and discards any in-flight enrolments. Cannot be undone.`,
      )
    ) {
      return;
    }
    setError(null);
    setDeleting(true);
    try {
      await deleteSequence(projectId, attached.id);
      onDeleted(attached.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete sequence');
      setDeleting(false);
    }
  }

  if (attached) {
    const counts = detail?.enrolmentCounts;
    const isActive = attached.status === 'active';

    return (
      <div className="rounded-card border-[1.5px] border-teal/40 bg-teal/5 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <p className="font-medium text-[13px] text-charcoal">
                Sequence: <span className="font-mono">{attached.name}</span>
              </p>
              <span
                className={`inline-flex items-center gap-1 rounded-pill border-[1.5px] px-2 py-0.5 text-[10px] font-mono uppercase tracking-[0.1em] ${
                  isActive
                    ? 'border-teal-deep text-teal-deep bg-teal/10'
                    : 'border-charcoal/40 text-charcoal-soft bg-cream-warm'
                }`}
              >
                {isActive ? '● active' : '◌ ' + attached.status}
              </span>
            </div>
            <p className="text-[11px] font-mono text-charcoal-soft">
              Survivors of this rule are auto-enrolled instead of receiving a single draft.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                void handleStatusToggle();
              }}
              disabled={statusBusy}
              className="text-xs font-mono text-teal-deep hover:opacity-70 disabled:opacity-50"
              aria-label={
                isActive
                  ? 'Pause sequence'
                  : attached.status === 'draft'
                    ? 'Activate sequence'
                    : 'Resume sequence'
              }
            >
              {statusBusy
                ? '…'
                : isActive
                  ? 'Pause'
                  : attached.status === 'draft'
                    ? 'Activate'
                    : 'Resume'}
            </button>
            <button
              type="button"
              onClick={() => {
                void handleDelete();
              }}
              disabled={deleting}
              className="text-xs font-mono text-rust hover:opacity-70 disabled:opacity-50"
              aria-label="Revert to single-shot"
            >
              {deleting ? 'Reverting…' : 'Revert to single-shot'}
            </button>
          </div>
        </div>

        {/* Enrolment counts */}
        {counts && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-charcoal-soft">
            <span>
              <span className="text-charcoal">{counts.active}</span> active
            </span>
            {counts.byStep.length > 0 && (
              <span>
                {counts.byStep.map((s) => `step ${s.stepIndex + 1}: ${s.count}`).join(' · ')}
              </span>
            )}
            <span>
              <span className="text-charcoal">{counts.completed}</span> completed
            </span>
            {counts.exitedEarly > 0 && (
              <span>
                <span className="text-charcoal">{counts.exitedEarly}</span> exited early
              </span>
            )}
          </div>
        )}

        {detail && detail.steps.length > 0 && (
          <ol className="space-y-1 text-[12px] font-mono text-charcoal-soft list-decimal pl-5">
            {detail.steps.map((step) => (
              <li key={step.id}>
                {step.delayHours === 0 ? 'send immediately' : `wait ${step.delayHours}h, then send`}
                {step.templateId && ` (template ${step.templateId.slice(0, 8)}…)`}
              </li>
            ))}
          </ol>
        )}

        <p className="text-[11px] font-mono text-charcoal-soft">
          Per-step editing (custom delays, template per step, A/B variants) ships in a follow-up.
          For now, revert + recreate to change the cadence.
        </p>

        {error && (
          <p className="text-xs text-rust" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-card border-[1.5px] border-teal/40 bg-teal/5 p-4 space-y-3">
      <div className="space-y-1">
        <p className="text-[13px] font-medium text-charcoal">Follow-up cadence</p>
        <p className="text-[11px] font-mono text-charcoal-soft">
          Every rule ships with a sensible default cadence. Tweak the step count and delays here if
          your product needs a different rhythm.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
            htmlFor={`seq-step-count-${ruleConfigId}`}
          >
            Step count
          </label>
          <Input
            id={`seq-step-count-${ruleConfigId}`}
            type="number"
            min={1}
            max={6}
            value={stepCount}
            onChange={(e) => setStepCount(Number(e.target.value))}
            className="mt-1 h-8 w-24 font-mono"
            aria-label="Number of sequence steps"
          />
        </div>
        <div>
          <label
            className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
            htmlFor={`seq-delay-${ruleConfigId}`}
          >
            Hours between steps
          </label>
          <Input
            id={`seq-delay-${ruleConfigId}`}
            type="number"
            min={1}
            max={168}
            value={delayHours}
            onChange={(e) => setDelayHours(Number(e.target.value))}
            className="mt-1 h-8 w-24 font-mono"
            aria-label="Hours between sequence steps"
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            void handleCreate();
          }}
          disabled={submitting}
          className="rounded-pill bg-charcoal px-3 py-1 text-xs font-medium font-sans text-cream hover:bg-charcoal/80 disabled:opacity-50"
          aria-label="Create sequence"
        >
          {submitting ? 'Creating…' : 'Create sequence'}
        </button>
        <p className="text-[11px] font-mono text-charcoal-soft">
          Step 1 fires immediately; subsequent steps every {delayHours}h.
        </p>
      </div>

      {error && (
        <p className="text-xs text-rust" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function TriggerRuleRow({
  rule,
  projectId,
  attachedSequence,
  showAdvanced,
  onUpdate,
  onDelete,
  onSequenceCreated,
  onSequenceDeleted,
  onSequenceStatusChanged,
}: TriggerRuleRowProps) {
  const [toggling, setToggling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [predicateOpen, setPredicateOpen] = useState(false);
  const [sequenceOpen, setSequenceOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCustom = rule.kind === 'custom_segment';

  async function handleToggle() {
    setError(null);
    setToggling(true);
    try {
      const updated = await patchTriggerRule(projectId, rule.id, { enabled: !rule.enabled });
      onUpdate(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to toggle rule');
    } finally {
      setToggling(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete rule "${rule.name}"? This cannot be undone.`)) return;
    setError(null);
    setDeleting(true);
    try {
      await deleteTriggerRule(projectId, rule.id);
      onDelete(rule.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete rule');
      setDeleting(false);
    }
  }

  async function handleRefresh() {
    setError(null);
    setRefreshing(true);
    try {
      const result = await dryRunTriggerRule(projectId, rule.id);
      // Optimistically update audienceSize and lastDryRunAt
      onUpdate({
        ...rule,
        audienceSize: result.audienceSize,
        lastDryRunAt: new Date().toISOString(),
        lastDryRunCount: result.audienceSize,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to refresh audience');
    } finally {
      setRefreshing(false);
    }
  }

  const predicatePreview =
    Object.keys(rule.predicateJson).length === 0
      ? '(no predicate)'
      : JSON.stringify(rule.predicateJson, null, 2);

  return (
    <div className="border-b-[1.5px] border-line last:border-b-0">
      <div className="grid grid-cols-12 items-center gap-2 px-5 py-3 hover:bg-cream">
        {/* Kind */}
        <div className="col-span-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-charcoal-soft">
            {kindLabel(rule.kind)}
          </span>
        </div>

        {/* Name + one-line description — widens when advanced columns
            are hidden so the row stays full-width on a 12-col grid.
            Description is a static lookup from TRIGGER_RULE_DESCRIPTIONS
            in shared so it stays consistent between the FE settings page
            and any other surface that wants to explain a rule. */}
        {/* Name + description.
            `rule.name` is founder-editable metadata, separate from
            `rule.kind`. Standard rules ship with an empty name because
            the kind column already identifies them — we used to render
            "(unnamed)" here which read as a defect ("what am I supposed
            to fill in?"). Now:
              - Standard rule with empty name → show the title-cased
                kind label so the row still has a visible heading.
              - Custom rule with empty name → show "Untitled custom
                rule" since those genuinely need a name to be
                distinguishable in the list.
              - Any rule with an explicit name → show the founder's
                name verbatim. */}
        <div className={`${showAdvanced ? 'col-span-2' : 'col-span-5'} min-w-0`}>
          <p
            className="font-medium text-[13px] text-charcoal truncate"
            title={rule.name || kindLabel(rule.kind)}
          >
            {rule.name ? (
              rule.name
            ) : rule.kind === 'custom_segment' ? (
              <span className="italic text-charcoal-soft">Untitled custom rule</span>
            ) : (
              <span className="capitalize">{kindLabel(rule.kind)}</span>
            )}
          </p>
          <p
            className="text-[11px] text-charcoal-soft line-clamp-1 mt-0.5"
            title={TRIGGER_RULE_DESCRIPTIONS[rule.kind as TriggerRuleKind] ?? ''}
          >
            {TRIGGER_RULE_DESCRIPTIONS[rule.kind as TriggerRuleKind] ?? ''}
          </p>
        </div>

        {/* Enabled toggle */}
        <div className="col-span-1">
          <button
            type="button"
            role="switch"
            aria-checked={rule.enabled}
            aria-label={`${rule.enabled ? 'Disable' : 'Enable'} ${rule.name}`}
            onClick={() => {
              void handleToggle();
            }}
            disabled={toggling}
            className={`
              relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus-visible:outline
              disabled:opacity-50 cursor-pointer
              ${rule.enabled ? 'bg-teal-deep' : 'bg-charcoal/20'}
            `}
          >
            <span
              className={`
                inline-block h-3 w-3 transform rounded-full bg-white transition-transform
                ${rule.enabled ? 'translate-x-5' : 'translate-x-1'}
              `}
            />
          </button>
        </div>

        {/* Priority (advanced) */}
        {showAdvanced && (
          <div className="col-span-1">
            <span className="font-mono text-[12px] text-charcoal-soft">{rule.priority}</span>
          </div>
        )}

        {/* Predicate preview (advanced) */}
        {showAdvanced && (
          <div className="col-span-2">
            <button
              type="button"
              onClick={() => setPredicateOpen((o) => !o)}
              className="font-mono text-[11px] text-charcoal-soft hover:text-charcoal truncate max-w-full"
              aria-expanded={predicateOpen}
              aria-label="Toggle predicate preview"
            >
              {predicateOpen ? '▾' : '▸'}{' '}
              {Object.keys(rule.predicateJson).length > 0
                ? `{${Object.keys(rule.predicateJson).join(', ')}}`
                : '(empty)'}
            </button>
          </div>
        )}

        {/* Audience size */}
        <div className={showAdvanced ? 'col-span-1' : 'col-span-2'}>
          <span
            className="font-mono text-[12px] text-charcoal"
            title={rule.lastDryRunAt ? `Last run: ${formatIso(rule.lastDryRunAt)}` : undefined}
          >
            {rule.audienceSize != null ? rule.audienceSize.toLocaleString() : '—'}
          </span>
        </div>

        {/* Template (advanced) */}
        {showAdvanced && (
          <div className="col-span-1">
            <span className="font-mono text-[11px] text-charcoal-soft">
              {rule.templateId ? rule.templateId.slice(0, 8) + '…' : '—'}
            </span>
          </div>
        )}

        {/* Updated at (advanced) */}
        {showAdvanced && (
          <div className="col-span-1">
            <span className="font-mono text-[11px] text-charcoal-soft">
              {formatIso(rule.updatedAt)}
            </span>
          </div>
        )}

        {/* Actions — widens when advanced columns are hidden. */}
        <div
          className={`${showAdvanced ? 'col-span-1' : 'col-span-2'} flex items-center justify-end gap-2`}
        >
          <button
            type="button"
            onClick={() => setSequenceOpen((o) => !o)}
            className="font-mono text-[11px] text-teal-deep hover:opacity-70"
            aria-expanded={sequenceOpen}
            aria-label={
              attachedSequence ? `Edit cadence for ${rule.name}` : `Add cadence to ${rule.name}`
            }
          >
            {attachedSequence
              ? `↪ ${attachedSequence.status === 'active' ? '●' : '◌'} cadence`
              : '+ cadence'}
          </button>
          {isCustom && (
            <>
              <button
                type="button"
                onClick={() => {
                  void handleRefresh();
                }}
                disabled={refreshing}
                className="font-mono text-[11px] text-teal-deep hover:opacity-70 disabled:opacity-50"
                aria-label={`Refresh audience for ${rule.name}`}
              >
                {refreshing ? '…' : '↻'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleDelete();
                }}
                disabled={deleting}
                className="font-mono text-[11px] text-rust hover:opacity-70 disabled:opacity-50"
                aria-label={`Delete ${rule.name}`}
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sequence panel */}
      {sequenceOpen && (
        <div className="px-5 pb-3">
          <RuleSequencePanel
            projectId={projectId}
            ruleConfigId={rule.id}
            ruleName={rule.name || kindLabel(rule.kind)}
            attached={attachedSequence}
            onCreated={(seq) => {
              onSequenceCreated(seq);
            }}
            onDeleted={(sid) => {
              onSequenceDeleted(sid);
            }}
            onStatusChanged={(seq) => {
              onSequenceStatusChanged(seq);
            }}
          />
        </div>
      )}

      {/* Predicate expanded view */}
      {predicateOpen && (
        <div className="px-5 pb-3">
          <pre className="font-mono text-[11px] text-charcoal-soft bg-cream-warm rounded p-3 overflow-x-auto whitespace-pre-wrap break-all">
            {predicatePreview}
          </pre>
        </div>
      )}

      {/* Clone history */}
      {rule.cloneHistory.length > 0 && (
        <div>
          {rule.cloneHistory.map((clone) => (
            <CloneHistoryRow key={clone.id} {...clone} />
          ))}
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="px-5 pb-2">
          <p className="text-xs text-rust" role="alert">
            {error}
          </p>
        </div>
      )}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  projectId: string;
}

export function TriggerRulesSection({ projectId }: Props) {
  const [rules, setRules] = useState<TriggerRule[]>([]);
  const [sequencesByRuleConfigId, setSequencesByRuleConfigId] = useState<Map<string, Sequence>>(
    new Map(),
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([listTriggerRules(projectId), listSequences(projectId)])
      .then(([rows, sequences]) => {
        if (cancelled) return;
        setRules(rows);
        const map = new Map<string, Sequence>();
        for (const seq of sequences) {
          if (seq.triggerRuleConfigId) {
            map.set(seq.triggerRuleConfigId, seq);
          }
        }
        setSequencesByRuleConfigId(map);
      })
      .catch((err) => {
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : 'Failed to load trigger rules');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function handleUpdate(updated: TriggerRule) {
    setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }

  function handleDelete(id: string) {
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  function handleSequenceCreated(seq: Sequence) {
    if (!seq.triggerRuleConfigId) return;
    setSequencesByRuleConfigId((prev) => {
      const next = new Map(prev);
      next.set(seq.triggerRuleConfigId!, seq);
      return next;
    });
  }

  function handleSequenceDeleted(sequenceId: string) {
    setSequencesByRuleConfigId((prev) => {
      const next = new Map(prev);
      for (const [ruleId, seq] of next) {
        if (seq.id === sequenceId) {
          next.delete(ruleId);
          break;
        }
      }
      return next;
    });
  }

  function handleSequenceStatusChanged(seq: Sequence) {
    if (!seq.triggerRuleConfigId) return;
    setSequencesByRuleConfigId((prev) => {
      const next = new Map(prev);
      next.set(seq.triggerRuleConfigId!, seq);
      return next;
    });
  }

  const standardCount = rules.filter((r) => r.kind !== 'custom_segment').length;
  const customCount = rules.filter((r) => r.kind === 'custom_segment').length;

  // R9: defaults already work; the per-rule Pri / Predicate / Template /
  // Updated columns are operator-debug surfaces, not daily founder UX.
  // Hide them behind a toggle so the section reads "five managed rules"
  // by default rather than "configure these knobs".
  const [showAdvanced, setShowAdvanced] = useState(false);

  return (
    <div className="space-y-4">
      {/* Stats + advanced toggle */}
      {!loading && !loadError && (
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-mono text-charcoal-soft">
            {standardCount} standard rule{standardCount !== 1 ? 's' : ''} · {customCount} custom
            rule{customCount !== 1 ? 's' : ''}. Standard rules cannot be deleted — only
            toggled&nbsp;on/off.
          </p>
          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className="font-mono text-[11px] text-teal-deep hover:opacity-70"
            aria-pressed={showAdvanced}
            aria-label="Toggle advanced rule columns"
          >
            {showAdvanced ? '− Hide advanced' : '+ Show advanced'}
          </button>
        </div>
      )}

      {loading && <p className="text-sm text-charcoal-soft font-mono">Loading trigger rules…</p>}
      {loadError && (
        <p className="text-sm text-rust" role="alert">
          {loadError}
        </p>
      )}

      {/* Received-events panel — answers the founder's two questions
          (which events have arrived, which ones haven't) before they
          have to scan the rules table to figure it out. Independent
          fetch so a slow events-summary endpoint doesn't gate the rules
          table render. */}
      <ReceivedEventsPanel projectId={projectId} />

      {!loading && !loadError && (
        <div className="border-[1.5px] border-line rounded-card overflow-hidden">
          {/* Column headers — mirror the row's conditional columns. */}
          <div className="grid grid-cols-12 gap-2 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
            <div className="col-span-2">Kind</div>
            <div className={showAdvanced ? 'col-span-2' : 'col-span-5'}>Name</div>
            <div className="col-span-1">On</div>
            {showAdvanced && <div className="col-span-1">Pri</div>}
            {showAdvanced && <div className="col-span-2">Predicate</div>}
            <div className={showAdvanced ? 'col-span-1' : 'col-span-2'}>Audience</div>
            {showAdvanced && <div className="col-span-1">Template</div>}
            {showAdvanced && <div className="col-span-1">Updated</div>}
            <div className={showAdvanced ? 'col-span-1' : 'col-span-2'} />
          </div>

          {rules.length === 0 ? (
            <p className="px-5 py-4 text-sm text-charcoal-soft font-mono">No trigger rules yet.</p>
          ) : (
            rules.map((rule) => (
              <TriggerRuleRow
                key={rule.id}
                rule={rule}
                projectId={projectId}
                attachedSequence={sequencesByRuleConfigId.get(rule.id) ?? null}
                showAdvanced={showAdvanced}
                onUpdate={handleUpdate}
                onDelete={handleDelete}
                onSequenceCreated={handleSequenceCreated}
                onSequenceDeleted={handleSequenceDeleted}
                onSequenceStatusChanged={handleSequenceStatusChanged}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}
