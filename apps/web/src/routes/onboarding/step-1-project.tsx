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

  // No projectId yet — we use a temporary key for scratch until the project is created
  const TEMP_PROJECT_ID = '__new__';
  const { patchScratch, setStep } = useWizardState(TEMP_PROJECT_ID);

  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setSubmitting(true);

    try {
      const project = await createProject({ name: name.trim(), timezone });

      // Store the new project as active
      localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);

      // Persist scratch state under the real project ID
      // We use the real wizard hook for the new project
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
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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

        <button
          type="submit"
          disabled={submitting}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
          aria-label="Create project and continue"
        >
          {submitting ? 'Creating…' : 'Create project & continue'}
        </button>
      </form>
    </div>
  );
}
