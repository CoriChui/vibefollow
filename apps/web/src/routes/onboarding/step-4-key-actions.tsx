import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { createKeyAction, listKeyActions } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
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
  description: string;
}

const EMPTY_DRAFT: KeyActionDraft = { eventName: '', weight: 1, description: '' };

export function Step4KeyActions() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [rows, setRows] = useState<KeyActionDraft[]>([{ ...EMPTY_DRAFT }]);
  const [loaded, setLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listKeyActions(projectId)
      .then((existing) => {
        if (existing.length > 0) {
          setRows(
            existing.map((ka) => ({
              id: ka.id,
              eventName: ka.eventNames[0] ?? '',
              weight: ka.weight,
              description: '',
            })),
          );
        }
      })
      .catch(() => {
        // Don't surface a fetch error — fall back to a single empty row so the form still works.
      })
      .finally(() => {
        setLoaded(true);
      });
  }, [projectId]);

  function handleRowChange(index: number, key: keyof KeyActionDraft, value: string | number) {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  }

  function addRow() {
    setRows((prev) => [...prev, { ...EMPTY_DRAFT }]);
  }

  function removeRow(index: number) {
    setRows((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const filled = rows.filter((r) => r.eventName.trim());
    if (filled.length === 0) {
      setError('Add at least one key action.');
      return;
    }

    const invalid = filled.find((r) => !EVENT_NAME_REGEX.test(r.eventName.trim()));
    if (invalid) {
      setError(
        `"${invalid.eventName.trim()}" is not a valid event name. Use lowercase snake_case (2-80 chars), start with a letter — e.g. "first_booking_made".`,
      );
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const newRows = filled.filter((r) => !r.id);
      for (const row of newRows) {
        const eventName = row.eventName.trim();
        await createKeyAction(projectId, {
          name: eventName,
          eventNames: [eventName],
          weight: Number(row.weight),
        });
      }
      setStep(4);
      await navigate('/onboarding/frequency');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create key actions');
    } finally {
      setSubmitting(false);
    }
  }

  const savedCount = rows.filter((r) => r.id).length;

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
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        Pick the 3–5 actions that signal a user is converting. We&apos;ll build the lifecycle around
        them.
      </p>

      {loaded && savedCount > 0 && (
        <div
          className="rounded-card border border-teal/30 bg-teal/10 px-3 py-2 text-xs text-teal-deep mb-6"
          role="status"
        >
          {savedCount} key action{savedCount === 1 ? '' : 's'} already saved. Add more below or
          continue.
        </div>
      )}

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
          + Add another action
        </button>

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={4} total={8} />
          <div className="ml-auto flex gap-3 items-center">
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
    </div>
  );
}
