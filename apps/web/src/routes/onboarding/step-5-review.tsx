import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  createKeyAction,
  listKeyActions,
  suggestKeyActions,
  type KeyAction,
  type KeyActionSuggestion,
} from '@/lib/onboarding-client';
import { getSettings, type ProjectSettings } from '@/lib/settings-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DotsLoader } from '@/components/icons/dots-loader';
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const TARGET_TOTAL_ROWS = 5;
const FREQUENCY_DESCRIPTIONS: Record<ProjectSettings['frequencyPreset'], string> = {
  conservative: '≤ 1 email / week per user',
  balanced: '≤ 2 emails / week per user',
  aggressive: '≤ 4 emails / week per user',
};

interface ReviewKeyAction {
  /** Set when the row is loaded from a saved KeyAction (locked, can't be unchecked). */
  id?: string;
  name: string;
  weight: number;
  isConversion: boolean;
  /** Founder pre-selection — saved rows are always true and disabled. */
  selected: boolean;
}

/**
 * Step 5 of the 5-step onboarding flow — review screen. Surfaces every default
 * the wizard applied without an explicit prompt:
 *
 *   - Key actions (AI-suggested for projects without saved actions; merged with
 *     saved actions for projects that already have some)
 *   - Cadence (server default — usually "balanced" / ≤2 emails per week)
 *   - Quiet hours, deadline, autopilot status (read-only summaries)
 *
 * Two CTAs:
 *   - "Save & finish" → batch-creates the checked unsaved key actions, then
 *     navigates to /projects/dashboard (single-page workspace, R16).
 *   - "Tweak in settings" → same batch save, then deep-links to /projects/settings.
 *
 * Both paths persist the founder's selections so closing the tab mid-flight
 * doesn't lose AI work.
 */
export function Step5Review() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyActions, setKeyActions] = useState<ReviewKeyAction[]>([]);
  const [settings, setSettings] = useState<ProjectSettings | null>(null);

  // ── Load defaults on mount ─────────────────────────────────────────────
  useEffect(() => {
    if (!projectId) {
      setError('Project context lost. Restart from /projects.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    void Promise.allSettled([
      listKeyActions(projectId),
      suggestKeyActions(projectId),
      getSettings(projectId),
    ]).then((results) => {
      if (cancelled) return;

      const existing: KeyAction[] = results[0].status === 'fulfilled' ? results[0].value : [];
      const suggestions: KeyActionSuggestion[] =
        results[1].status === 'fulfilled' ? results[1].value.suggestions : [];
      const fetchedSettings: ProjectSettings | null =
        results[2].status === 'fulfilled' ? results[2].value : null;

      const savedRows: ReviewKeyAction[] = existing.map((ka) => ({
        id: ka.id,
        name: ka.eventNames[0] ?? ka.name,
        weight: ka.weight,
        isConversion: ka.isConversion,
        selected: true,
      }));

      const savedNames = new Set(savedRows.map((r) => r.name));
      const slotsLeft = Math.max(TARGET_TOTAL_ROWS - savedRows.length, 0);
      const freshRows: ReviewKeyAction[] = suggestions
        .filter((s) => !savedNames.has(s.name))
        .slice(0, slotsLeft)
        .map((s) => ({
          name: s.name,
          weight: s.weight,
          isConversion: s.isConversion,
          selected: true,
        }));

      setKeyActions([...savedRows, ...freshRows]);
      setSettings(fetchedSettings);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function toggleRow(index: number) {
    setKeyActions((prev) =>
      prev.map((row, i) => (i === index && !row.id ? { ...row, selected: !row.selected } : row)),
    );
  }

  /**
   * Persist any checked, unsaved key actions before either CTA navigates away.
   * Returns true on success, false on error (error already surfaced).
   */
  async function persistSelections(): Promise<boolean> {
    const toCreate = keyActions.filter((r) => !r.id && r.selected);
    for (const row of toCreate) {
      try {
        await createKeyAction(projectId, {
          name: row.name,
          eventNames: [row.name],
          weight: row.weight,
          isConversion: row.isConversion,
        });
      } catch (err) {
        // A duplicate-name 409 isn't a hard failure — it just means the
        // action already exists for this project (re-entering review). Carry on.
        const message = err instanceof Error ? err.message : '';
        if (!/already exists|duplicate|conflict/i.test(message)) {
          setError(`Couldn't save "${row.name}": ${message || 'unknown error'}`);
          return false;
        }
      }
    }
    return true;
  }

  async function handleFinish() {
    setError(null);
    setSubmitting(true);
    try {
      const ok = await persistSelections();
      if (!ok) return;
      setStep(5);
      // Step 6 is the optional CSV import — the founder can skip it
      // and end up on the dashboard with no users imported, or upload
      // a list and pre-populate the project. Either way Step 6 owns
      // the navigation to /projects/dashboard.
      await navigate('/onboarding/import');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTweakInSettings() {
    setError(null);
    setSubmitting(true);
    try {
      const ok = await persistSelections();
      if (!ok) return;
      setStep(5);
      await navigate('/projects/settings');
    } finally {
      setSubmitting(false);
    }
  }

  // ── Settings summary helpers ───────────────────────────────────────────
  const cadenceLine = useMemo(() => {
    if (!settings) return 'Loading…';
    const freq = FREQUENCY_DESCRIPTIONS[settings.frequencyPreset];
    return `${freq} · auto-send deadline ${settings.deadlineHours} h`;
  }, [settings]);

  const quietLine = useMemo(() => {
    if (!settings) return 'Loading…';
    const fmt = (h: number) => `${h.toString().padStart(2, '0')}:00`;
    return `${fmt(settings.quietHoursStart)}–${fmt(settings.quietHoursEnd)} · client timezone`;
  }, [settings]);

  const autopilotLine = useMemo(() => {
    if (!settings) return 'Loading…';
    return settings.autoSendEnabled
      ? 'On — drafts auto-send at the deadline'
      : 'Off — every draft requires manual approval';
  }, [settings]);

  if (loading) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 05 / 06 — Review
        </Eyebrow>
        <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Reviewing the <em className="font-fraunces-display-soft italic text-orange">defaults…</em>
        </h2>
        <div className="flex flex-col items-start gap-3 py-8">
          <DotsLoader size={14} aria-label="Loading defaults" />
          <p className="text-sm text-charcoal-soft">
            Picking the moves that signal a converting user…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/connect" label="Connect &amp; verify" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 05 / 05 — Review
      </Eyebrow>
      <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Almost <em className="font-fraunces-display-soft italic text-orange">there.</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-8 max-w-[540px]">
        We&apos;ve pre-applied the defaults below. Uncheck anything you don&apos;t want, then save
        and head to the dashboard — or tweak everything in Settings.
      </p>

      {/* ── Key actions — interactive checklist ──────────────────────────── */}
      <section className="space-y-3 mb-8">
        <Eyebrow tone="rust" prefix="arrow">
          Key actions (the moves we&apos;ll watch)
        </Eyebrow>
        {keyActions.length === 0 ? (
          <p className="text-sm text-charcoal-soft italic">
            No suggestions available — add custom actions later in Settings.
          </p>
        ) : (
          <ul
            className="rounded-card border-[1.5px] border-charcoal divide-y divide-line"
            aria-label="Key action suggestions"
          >
            {keyActions.map((row, index) => (
              <li key={`${row.id ?? 'new'}-${row.name}`} className="px-4 py-3">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <Checkbox
                    checked={row.selected}
                    disabled={!!row.id}
                    onCheckedChange={() => toggleRow(index)}
                    aria-label={`Include ${row.name}`}
                  />
                  <span className="font-mono text-sm text-charcoal flex-1">{row.name}</span>
                  <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
                    weight {row.weight}
                  </span>
                  {row.isConversion && (
                    <span className="rounded-pill bg-orange/15 text-orange-deep px-2 py-0.5 text-[10px] font-mono uppercase tracking-[0.12em]">
                      conversion
                    </span>
                  )}
                  {row.id && (
                    <span className="rounded-pill bg-teal/10 text-teal-deep px-2 py-0.5 text-[10px] font-mono uppercase tracking-[0.12em]">
                      ✓ saved
                    </span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Cadence + quiet hours + autopilot — read-only ────────────────── */}
      <section className="space-y-3 mb-8">
        <Eyebrow tone="rust" prefix="arrow">
          Sending defaults
        </Eyebrow>
        <dl className="rounded-card border-[1.5px] border-charcoal divide-y divide-line">
          <div className="px-4 py-3 grid grid-cols-3 gap-4 items-baseline">
            <dt className="text-xs font-mono uppercase tracking-[0.12em] text-charcoal-soft">
              Cadence
            </dt>
            <dd className="col-span-2 text-sm text-charcoal">{cadenceLine}</dd>
          </div>
          <div className="px-4 py-3 grid grid-cols-3 gap-4 items-baseline">
            <dt className="text-xs font-mono uppercase tracking-[0.12em] text-charcoal-soft">
              Quiet hours
            </dt>
            <dd className="col-span-2 text-sm text-charcoal">{quietLine}</dd>
          </div>
          <div className="px-4 py-3 grid grid-cols-3 gap-4 items-baseline">
            <dt className="text-xs font-mono uppercase tracking-[0.12em] text-charcoal-soft">
              Autopilot
            </dt>
            <dd className="col-span-2 text-sm text-charcoal">{autopilotLine}</dd>
          </div>
        </dl>
        <p className="text-xs text-charcoal-soft">
          Change any of these any time in Settings — they take effect immediately.
        </p>
      </section>

      {error && (
        <p className="text-sm text-rust mb-4" role="alert">
          {error}
        </p>
      )}

      <footer className="flex items-center pt-6 mt-4 border-t-[1.5px] border-line">
        <StepDots current={5} total={6} />
        <div className="ml-auto flex gap-3 items-center">
          <button
            type="button"
            onClick={() => {
              void handleTweakInSettings();
            }}
            disabled={submitting}
            className="text-sm text-charcoal-soft hover:text-charcoal underline underline-offset-2 disabled:opacity-50"
            aria-label="Save and tweak in settings"
          >
            Tweak in settings
          </button>
          <Button
            type="button"
            variant="orange"
            size="touch"
            onClick={() => {
              void handleFinish();
            }}
            disabled={submitting}
            aria-label="Save and continue to import"
          >
            {submitting ? 'Saving…' : 'Save & continue →'}
          </Button>
        </div>
      </footer>
    </div>
  );
}
