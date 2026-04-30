import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { updateSettings, type FrequencyPreset } from '@/lib/settings-client';
import { useWizardState } from '@/lib/use-wizard-state';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const FREQUENCY_PRESETS: Array<{ value: FrequencyPreset; label: string; description: string }> = [
  {
    value: 'conservative',
    label: 'Conservative',
    description: 'Fewer emails, lower risk of unsubscribes.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    description: 'Default cadence for most SaaS products.',
  },
  {
    value: 'aggressive',
    label: 'Aggressive',
    description: 'More frequent follow-ups, higher engagement.',
  },
];

export function Step5Frequency() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [preset, setPreset] = useState<FrequencyPreset>('balanced');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await updateSettings(projectId, { frequencyPreset: preset });
      setStep(5);
      await navigate('/onboarding/email-domain');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save frequency');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Email frequency</h1>
        <p className="mt-1 text-sm text-gray-500">
          Choose how often the AI Revenue Manager will send lifecycle emails.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
        aria-label="Frequency form"
      >
        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-3">
          {FREQUENCY_PRESETS.map((p) => (
            <label key={p.value} className="flex items-start gap-3 cursor-pointer">
              <input
                type="radio"
                name="frequencyPreset"
                value={p.value}
                checked={preset === p.value}
                onChange={() => setPreset(p.value)}
                className="mt-0.5 h-4 w-4 text-blue-600 border-gray-300 focus:ring-blue-500"
                aria-label={`Frequency preset: ${p.label}`}
              />
              <div>
                <p className="text-sm font-medium text-gray-900">{p.label}</p>
                <p className="text-sm text-gray-500">{p.description}</p>
              </div>
            </label>
          ))}
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between">
          <Link to="/onboarding/key-actions" className="text-sm text-gray-400 hover:text-gray-600">
            ← Back
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
            aria-label="Save frequency and continue"
          >
            {submitting ? 'Saving…' : 'Save & continue'}
          </button>
        </div>
      </form>
    </div>
  );
}
