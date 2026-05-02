import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { createKeyAction, listKeyActions, suggestKeyActions } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { DotsLoader } from '@/components/icons/dots-loader';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

// Mirror of EVENT_NAME_REGEX in services/api/src/modules/key-actions/dto/create-key-action.dto.ts
// Keep in sync: lowercase snake_case, 2-80 chars, must start with a letter.
const EVENT_NAME_REGEX = /^[a-z][a-z0-9_]{1,79}$/;

interface KeyActionDraft {
  /** Set when the row was loaded from the API (already saved). Undefined for new rows. */
  id?: string;
  eventName: string;
  weight: number;
  isConversion: boolean;
  description: string;
}

const EMPTY_DRAFT: KeyActionDraft = {
  eventName: '',
  weight: 1,
  isConversion: false,
  description: '',
};

export function Step4KeyActions() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [rows, setRows] = useState<KeyActionDraft[]>([{ ...EMPTY_DRAFT }]);
  const [loaded, setLoaded] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listKeyActions(projectId)
      .then((existing) => {
        if (existing.length > 0) {
          // Project already has saved key actions — load them and skip suggestion call.
          setRows(
            existing.map((ka) => ({
              id: ka.id,
              eventName: ka.eventNames[0] ?? '',
              weight: ka.weight,
              isConversion: ka.isConversion,
              description: '',
            })),
          );
          setLoaded(true);
        } else {
          // First visit: ask the AI to pre-populate suggestions.
          setSuggesting(true);
          void suggestKeyActions(projectId)
            .then((result) => {
              if (result.suggestions.length > 0) {
                setRows(
                  result.suggestions.map((s) => ({
                    eventName: s.name,
                    weight: s.weight,
                    isConversion: s.isConversion,
                    description: '',
                  })),
                );
              }
              // Otherwise: keep the initial single empty row so the form still works.
            })
            .catch(() => {
              // Swallow — keep the single empty row so the form still works.
            })
            .finally(() => {
              setSuggesting(false);
              setLoaded(true);
            });
        }
      })
      .catch(() => {
        // Don't surface a fetch error — fall back to a single empty row so the form still works.
        setLoaded(true);
      });
  }, [projectId]);

  function handleRowChange(
    index: number,
    key: keyof KeyActionDraft,
    value: string | number | boolean,
  ) {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  }

  function addRow() {
    setRows((prev) => [...prev, { ...EMPTY_DRAFT }]);
  }

  function removeRow(index: number) {
    setRows((prev) => prev.filter((_, i) => i !== index));
  }

  /**
   * Core persistence: creates API rows for all unsaved filled rows.
   * Returns true on success, false on validation/API error (error state already set).
   */
  async function persistCurrentRows(): Promise<boolean> {
    const filled = rows.filter((r) => r.eventName.trim());
    if (filled.length === 0) {
      setError('Add at least one key action.');
      return false;
    }

    const invalid = filled.find((r) => !EVENT_NAME_REGEX.test(r.eventName.trim()));
    if (invalid) {
      setError(
        `"${invalid.eventName.trim()}" is not a valid event name. Use lowercase snake_case (2-80 chars), start with a letter — e.g. "first_booking_made".`,
      );
      return false;
    }

    const newRows = filled.filter((r) => !r.id);
    for (const row of newRows) {
      const eventName = row.eventName.trim();
      await createKeyAction(projectId, {
        name: eventName,
        eventNames: [eventName],
        weight: Number(row.weight),
        isConversion: row.isConversion,
      });
    }
    return true;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const ok = await persistCurrentRows();
      if (!ok) return;
      setStep(4);
      await navigate('/onboarding/frequency');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create key actions');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRefineLater() {
    setError(null);
    setSubmitting(true);
    try {
      const ok = await persistCurrentRows();
      if (!ok) return;
      setStep(4);
      await navigate('/onboarding/frequency');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save key actions');
    } finally {
      setSubmitting(false);
    }
  }

  const savedCount = rows.filter((r) => r.id).length;
  const isBusy = suggesting || !loaded;

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/kb" label="Knowledge base" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 04 / 08 — Key actions
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Which moves <em className="font-fraunces-display-soft italic text-orange">matter?</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-2 max-w-[540px]">
        Pick the 3–5 actions that signal a user is converting. We&apos;ll build the lifecycle around
        them.
      </p>
      <p className="text-[12px] text-charcoal-soft mb-2 max-w-[540px]">
        Custom event names only — names like <code>user_signed_up</code> or{' '}
        <code>payment_failed</code> are already handled by the lifecycle engine.
      </p>
      {!isBusy && !loaded && null}
      {loaded && savedCount === 0 && (
        <p className="text-charcoal-soft text-sm mb-10 max-w-[540px]">
          We picked these from your homepage and KB. Edit, delete, or add your own.
        </p>
      )}
      {loaded && savedCount > 0 && (
        <div
          className="rounded-card border border-teal/30 bg-teal/10 px-3 py-2 text-xs text-teal-deep mb-6"
          role="status"
        >
          {savedCount} key action{savedCount === 1 ? '' : 's'} already saved. Add more below or
          continue.
        </div>
      )}

      {isBusy ? (
        <div className="flex flex-col items-start gap-3 py-8">
          <DotsLoader size={14} aria-label="Generating key action suggestions" />
          <p className="text-sm text-charcoal-soft">Analysing your product…</p>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4"
          aria-label="Key actions form"
        >
          <div className="rounded-card border-[1.5px] border-charcoal divide-y divide-line">
            {rows.map((row, index) => (
              <div key={row.id ?? `new-${index}`} className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-charcoal-soft w-6">#{index + 1}</span>
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`event-name-${index}`}
                        className="block text-xs font-medium text-charcoal mb-1"
                      >
                        Event name
                        {row.id && (
                          <span className="ml-2 inline-flex items-center rounded-pill bg-teal/10 px-2 py-0.5 text-[10px] font-medium text-teal-deep">
                            ✓ saved
                          </span>
                        )}
                      </label>
                      <input
                        id={`event-name-${index}`}
                        type="text"
                        value={row.eventName}
                        onChange={(e) => handleRowChange(index, 'eventName', e.target.value)}
                        placeholder="e.g. signed_up"
                        readOnly={!!row.id}
                        className={[
                          'block w-full rounded-card border px-3 py-1.5 text-sm bg-paper focus:outline-none focus:ring-1 focus:ring-orange',
                          row.id
                            ? 'border-line text-charcoal-soft cursor-not-allowed'
                            : 'border-charcoal',
                        ].join(' ')}
                        aria-label={`Event name for action ${index + 1}`}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`weight-${index}`}
                        className="block text-xs font-medium text-charcoal mb-1"
                      >
                        Weight
                      </label>
                      <input
                        id={`weight-${index}`}
                        type="number"
                        min={1}
                        max={10}
                        value={row.weight}
                        onChange={(e) => handleRowChange(index, 'weight', Number(e.target.value))}
                        readOnly={!!row.id}
                        className={[
                          'block w-full rounded-card border px-3 py-1.5 text-sm bg-paper focus:outline-none focus:ring-1 focus:ring-orange',
                          row.id
                            ? 'border-line text-charcoal-soft cursor-not-allowed'
                            : 'border-charcoal',
                        ].join(' ')}
                        aria-label={`Weight for action ${index + 1}`}
                      />
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                      <input
                        id={`is-conversion-${index}`}
                        type="checkbox"
                        checked={row.isConversion}
                        onChange={(e) => handleRowChange(index, 'isConversion', e.target.checked)}
                        disabled={!!row.id}
                        className="h-4 w-4 accent-orange disabled:cursor-not-allowed"
                        aria-label={`Is conversion for action ${index + 1}`}
                      />
                      <label
                        htmlFor={`is-conversion-${index}`}
                        className="text-xs font-medium text-charcoal"
                      >
                        Conversion event
                      </label>
                    </div>
                    <div className="sm:col-span-3">
                      <label
                        htmlFor={`description-${index}`}
                        className="block text-xs font-medium text-charcoal mb-1"
                      >
                        Description (optional)
                      </label>
                      <Input
                        id={`description-${index}`}
                        type="text"
                        value={row.description}
                        onChange={(e) => handleRowChange(index, 'description', e.target.value)}
                        placeholder="What does this event mean?"
                        aria-label={`Description for action ${index + 1}`}
                      />
                    </div>
                  </div>
                  {rows.length > 1 && !row.id && (
                    <button
                      type="button"
                      onClick={() => removeRow(index)}
                      className="self-start mt-6 text-xs text-rust hover:text-rust/70"
                      aria-label={`Remove action ${index + 1}`}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addRow}
            className="text-sm text-teal-deep hover:text-teal font-medium"
            aria-label="Add key action"
          >
            + Add custom action
          </button>

          {error && (
            <p className="text-sm text-rust" role="alert">
              {error}
            </p>
          )}

          <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
            <StepDots current={4} total={8} />
            <div className="ml-auto flex gap-3 items-center">
              <button
                type="button"
                onClick={() => {
                  void handleRefineLater();
                }}
                disabled={submitting}
                className="text-sm text-charcoal-soft hover:text-charcoal underline underline-offset-2 disabled:opacity-50"
                aria-label="Refine this later"
              >
                Refine this later
              </button>
              <Button
                variant="orange"
                type="submit"
                disabled={submitting}
                aria-label="Save key actions and continue"
              >
                {submitting ? 'Saving…' : 'Save & continue →'}
              </Button>
            </div>
          </footer>
        </form>
      )}
    </div>
  );
}
