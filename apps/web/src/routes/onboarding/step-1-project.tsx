import { useState } from 'react';
import { useNavigate } from 'react-router';
import { createProject } from '@/lib/auth-client';
import { useWizardState } from '@/lib/use-wizard-state';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const TIMEZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin'];
  }
})();

export function Step1Project() {
  const navigate = useNavigate();

  // If the founder already created a project earlier in this onboarding pass and is
  // navigating back, ACTIVE_PROJECT_KEY is set. We use that project's scratch to
  // pre-populate the form. Otherwise we use the temp scratch under '__new__'.
  const TEMP_PROJECT_ID = '__new__';
  const existingProjectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const scratchKey = existingProjectId || TEMP_PROJECT_ID;
  const { state, patchScratch, setStep } = useWizardState(scratchKey);

  const [name, setName] = useState(state.scratch.projectName ?? '');
  const [timezone, setTimezone] = useState(state.scratch.projectTimezone ?? 'UTC');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setSubmitting(true);

    try {
      // If a project already exists for this onboarding pass, skip the create — just
      // navigate forward. Editing the project name post-creation belongs in Settings.
      if (existingProjectId) {
        setStep(1);
        await navigate('/onboarding/site-read');
        return;
      }

      const project = await createProject({ name: name.trim(), timezone });

      // Store the new project as active
      localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);

      // Persist scratch state under the real project ID
      const rawKey = `arm.onboarding.${project.id}`;
      const initial = {
        highestStep: 1,
        scratch: { projectName: project.name, projectTimezone: project.timezone },
      };
      localStorage.setItem(rawKey, JSON.stringify(initial));

      // Also patch the temp scratch for any consumers that read it
      patchScratch({ projectName: project.name, projectTimezone: project.timezone });
      setStep(1);

      await navigate('/onboarding/site-read');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Create your project</h1>
        <p className="mt-1 text-sm text-gray-500">
          Give your project a name and set the timezone for email scheduling.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="bg-white rounded-lg border border-gray-200 p-6 space-y-4"
        aria-label="Create project form"
      >
        <div>
          <label htmlFor="project-name" className="block text-sm font-medium text-gray-700">
            Project name
          </label>
          <input
            id="project-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My SaaS"
            readOnly={!!existingProjectId}
            className={[
              'mt-1 block w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-1',
              existingProjectId
                ? 'border-gray-200 bg-gray-50 text-gray-600 cursor-not-allowed'
                : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500',
            ].join(' ')}
            aria-label="Project name"
          />
        </div>

        <div>
          <label htmlFor="project-timezone" className="block text-sm font-medium text-gray-700">
            Timezone
          </label>
          <select
            id="project-timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            disabled={!!existingProjectId}
            className={[
              'mt-1 block w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-1',
              existingProjectId
                ? 'border-gray-200 bg-gray-50 text-gray-600 cursor-not-allowed'
                : 'border-gray-300 focus:border-blue-500 focus:ring-blue-500',
            ].join(' ')}
            aria-label="Project timezone"
          >
            {TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        {existingProjectId && (
          <p className="text-xs text-gray-500">
            ✓ Project already created. Edit the name later in Settings.
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
          aria-label="Create project and continue"
        >
          {submitting ? 'Creating…' : existingProjectId ? 'Continue' : 'Create project & continue'}
        </button>
      </form>
    </div>
  );
}
