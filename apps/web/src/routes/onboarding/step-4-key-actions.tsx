import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { createKeyAction, listKeyActions } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';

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

  // On mount, fetch existing key actions so the form is pre-populated when the
  // founder navigates back through onboarding. Each row carries its DB `id` so
  // the submit handler knows to skip POSTing it again.
  useEffect(() => {
    void listKeyActions(projectId)
      .then((existing) => {
        if (existing.length > 0) {
          setRows(
            existing.map((ka) => ({
              id: ka.id,
              eventName: ka.eventNames[0] ?? '',
              weight: ka.weight,
              description: '', // descriptions are not yet persisted server-side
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

    // Mirror of backend DTO regex; surface a clean inline message before round-tripping a 400.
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
      // Only POST rows that are NEW (no `id` from the initial load). Rows that already
      // exist in the DB are passed through untouched — the founder can manage them via
      // the post-onboarding Settings page once that ships.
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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Key actions</h1>
        <p className="mt-1 text-sm text-gray-500">
          Define the events that indicate user progress (e.g. &ldquo;signed_up&rdquo;,
          &ldquo;upgraded&rdquo;). Higher weight = more important.
        </p>
      </div>

      {loaded && savedCount > 0 && (
        <div
          className="rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-800"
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
        <div className="bg-white rounded-lg border border-gray-200 divide-y divide-gray-100">
          {rows.map((row, index) => (
            <div key={row.id ?? `new-${index}`} className="p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-gray-400 w-6">#{index + 1}</span>
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor={`event-name-${index}`}
                      className="block text-xs font-medium text-gray-600 mb-1"
                    >
                      Event name
                      {row.id && (
                        <span className="ml-2 inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-medium text-green-700">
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
                        'block w-full rounded-md border px-3 py-1.5 text-sm focus:outline-none focus:ring-1',
                        row.id
                          ? 'border-gray-200 bg-gray-50 text-gray-600 cursor-not-allowed'
                          : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500',
                      ].join(' ')}
                      aria-label={`Event name for action ${index + 1}`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`weight-${index}`}
                      className="block text-xs font-medium text-gray-600 mb-1"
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
                        'block w-full rounded-md border px-3 py-1.5 text-sm focus:outline-none focus:ring-1',
                        row.id
                          ? 'border-gray-200 bg-gray-50 text-gray-600 cursor-not-allowed'
                          : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500',
                      ].join(' ')}
                      aria-label={`Weight for action ${index + 1}`}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`description-${index}`}
                      className="block text-xs font-medium text-gray-600 mb-1"
                    >
                      Description (optional)
                    </label>
                    <input
                      id={`description-${index}`}
                      type="text"
                      value={row.description}
                      onChange={(e) => handleRowChange(index, 'description', e.target.value)}
                      placeholder="What does this event mean?"
                      className="block w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      aria-label={`Description for action ${index + 1}`}
                    />
                  </div>
                </div>
                {rows.length > 1 && !row.id && (
                  <button
                    type="button"
                    onClick={() => removeRow(index)}
                    className="self-start mt-6 text-xs text-red-500 hover:text-red-700"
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
          className="text-sm text-blue-600 hover:text-blue-800 font-medium"
          aria-label="Add key action"
        >
          + Add another action
        </button>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between pt-2">
          <Link to="/onboarding/kb" className="text-sm text-gray-400 hover:text-gray-600">
            ← Back
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
            aria-label="Save key actions and continue"
          >
            {submitting ? 'Saving…' : 'Save & continue'}
          </button>
        </div>
      </form>
    </div>
  );
}
