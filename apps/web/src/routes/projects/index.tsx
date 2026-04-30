// Stub — full dashboard ships in feature 10.
import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { DateTime } from 'luxon';
import { getProjects, createProject } from '../../lib/auth-client';
import type { Project } from '../../lib/auth-client';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const ONBOARDING_KEY_PREFIX = 'arm.onboarding.';

/** Return true if the wizard state for a project is incomplete (highestStep < 8) */
function isWizardIncomplete(projectId: string): boolean {
  try {
    const raw = localStorage.getItem(`${ONBOARDING_KEY_PREFIX}${projectId}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { highestStep?: number };
    return typeof parsed.highestStep === 'number' && parsed.highestStep < 8;
  } catch {
    return false;
  }
}

/** Map step number to the route where onboarding should resume */
function resumeStepPath(projectId: string): string {
  try {
    const raw = localStorage.getItem(`${ONBOARDING_KEY_PREFIX}${projectId}`);
    if (!raw) return '/onboarding/project';
    const parsed = JSON.parse(raw) as { highestStep?: number };
    const step = typeof parsed.highestStep === 'number' ? parsed.highestStep + 1 : 1;
    const paths: Record<number, string> = {
      1: '/onboarding/site-read',
      2: '/onboarding/kb',
      3: '/onboarding/key-actions',
      4: '/onboarding/frequency',
      5: '/onboarding/email-domain',
      6: '/onboarding/api-key',
      7: '/onboarding/test-email',
      8: '/onboarding/test-email',
    };
    return paths[step] ?? '/onboarding/project';
  } catch {
    return '/onboarding/project';
  }
}

const TIMEZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin'];
  }
})();

function formatProjectDate(isoString: string): string {
  // Use Luxon — never new Date(string)
  return DateTime.fromISO(isoString, { zone: 'UTC' }).toFormat('dd MMM yyyy');
}

export function ProjectsPicker() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_PROJECT_KEY),
  );
  const [redirectToOnboarding, setRedirectToOnboarding] = useState(false);

  // Create-project form state
  const [newName, setNewName] = useState('');
  const [newTimezone, setNewTimezone] = useState('UTC');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  async function fetchProjects() {
    setLoading(true);
    setError(null);
    try {
      const data = await getProjects();
      setProjects(data);
      // Redirect to onboarding if no projects exist
      if (data.length === 0) {
        setRedirectToOnboarding(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchProjects();
  }, []);

  function selectProject(id: string) {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    setActiveId(id);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      await createProject({ name: newName, timezone: newTimezone });
      setNewName('');
      setNewTimezone('UTC');
      await fetchProjects();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  }

  // Redirect to onboarding when there are no projects
  if (!loading && redirectToOnboarding) {
    return <Navigate to="/onboarding/project" replace />;
  }

  // Check if active project has an incomplete wizard
  const incompleteProjectId = activeId && isWizardIncomplete(activeId) ? activeId : null;

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-2xl mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Your Projects</h1>
          <p className="mt-1 text-sm text-gray-500">Select a project to continue.</p>
        </div>

        {/* Resume onboarding banner — only shown when active project has incomplete wizard */}
        {incompleteProjectId && (
          <div
            className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex items-center justify-between"
            role="status"
            aria-label="Resume onboarding banner"
          >
            <div>
              <p className="text-sm font-medium text-amber-800">Onboarding incomplete</p>
              <p className="text-sm text-amber-700 mt-0.5">
                You have an unfinished setup for the active project.
              </p>
            </div>
            <Link
              to={resumeStepPath(incompleteProjectId)}
              onClick={() => localStorage.setItem(ACTIVE_PROJECT_KEY, incompleteProjectId)}
              className="ml-4 flex-shrink-0 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              aria-label="Resume onboarding"
            >
              Resume onboarding
            </Link>
          </div>
        )}

        {loading && <p className="text-sm text-gray-500">Loading projects…</p>}
        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        {!loading && projects.length === 0 && (
          <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center">
            <p className="text-gray-500">No projects yet.</p>
            <p className="mt-1 text-sm text-gray-400">Create your first project below.</p>
          </div>
        )}

        {projects.length > 0 && (
          <ul className="space-y-3">
            {projects.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  onClick={() => selectProject(project.id)}
                  className={`w-full text-left rounded-lg border p-4 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                    activeId === project.id
                      ? 'border-blue-500 bg-blue-50'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-gray-900">{project.name}</span>
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                        project.status === 'active'
                          ? 'bg-green-100 text-green-700'
                          : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {project.status}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-gray-500">
                    {project.timezone} · Created {formatProjectDate(project.createdAt)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="rounded-lg border border-gray-200 bg-white p-6">
          <h2 className="text-base font-semibold text-gray-900 mb-4">Create project</h2>
          <form
            onSubmit={(e) => {
              void handleCreate(e);
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="project-name" className="block text-sm font-medium text-gray-700">
                Name
              </label>
              <input
                id="project-name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="project-timezone" className="block text-sm font-medium text-gray-700">
                Timezone
              </label>
              <select
                id="project-timezone"
                value={newTimezone}
                onChange={(e) => setNewTimezone(e.target.value)}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            {createError && (
              <p className="text-sm text-red-600" role="alert">
                {createError}
              </p>
            )}

            <button
              type="submit"
              disabled={creating}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
            >
              {creating ? 'Creating…' : 'Create project'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
