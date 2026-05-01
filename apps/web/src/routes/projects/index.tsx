// Projects — portfolio card grid with operational health stats.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DateTime } from 'luxon';
import { getProjects, createProject } from '../../lib/auth-client';
import type { Project } from '../../lib/auth-client';
import { fetchProjectStats } from '@/lib/projects-stats-client';
import type { ProjectStats } from '@/lib/projects-stats-client';
import { SectionHead } from '@/components/ui/section-head';
import { Button } from '@/components/ui/button';
import { ProjectCard } from '@/components/projects/project-card';
import { CreateProjectCard } from '@/components/projects/create-project-card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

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
  return DateTime.fromISO(isoString, { zone: 'UTC' }).toFormat('dd MMM yyyy');
}

function projectUrgency(stats: ProjectStats | 'loading' | 'error'): number {
  if (stats === 'loading' || stats === 'error') return 0;
  return (stats.pendingDrafts ?? 0) + (stats.repliesWaiting ?? 0);
}

export function ProjectsPicker() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_PROJECT_KEY),
  );

  const [statsByProject, setStatsByProject] = useState<
    Record<string, ProjectStats | 'loading' | 'error'>
  >({});

  // Create-project dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTimezone, setNewTimezone] = useState('UTC');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  async function doFetchProjects() {
    setLoading(true);
    setError(null);
    try {
      const data = await getProjects();
      setProjects(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void doFetchProjects();
  }, []);

  // Fetch stats for all projects in parallel
  useEffect(() => {
    if (projects.length === 0) return;

    setStatsByProject(Object.fromEntries(projects.map((p) => [p.id, 'loading' as const])));

    void Promise.allSettled(
      projects.map(async (p) => {
        try {
          const stats = await fetchProjectStats(p.id);
          return [p.id, stats] as const;
        } catch {
          return [p.id, 'error' as const] as const;
        }
      }),
    ).then((results) => {
      const next: Record<string, ProjectStats | 'error'> = {};
      for (const r of results) {
        if (r.status === 'fulfilled') {
          const [id, stats] = r.value;
          next[id] = stats;
        }
      }
      setStatsByProject((prev) => ({ ...prev, ...next }));
    });
  }, [projects]);

  function selectProject(id: string) {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    setActiveId(id);
    void navigate('/projects/queue');
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      await createProject({ name: newName, timezone: newTimezone });
      setNewName('');
      setNewTimezone('UTC');
      setDialogOpen(false);
      await doFetchProjects();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  }

  const incompleteProjectId = activeId && isWizardIncomplete(activeId) ? activeId : null;

  // Sort projects by urgency desc, tiebreak by most-recent activity
  const sortedProjects = [...projects].sort((a, b) => {
    const ua = projectUrgency(statsByProject[a.id] ?? 'loading');
    const ub = projectUrgency(statsByProject[b.id] ?? 'loading');
    if (ub !== ua) return ub - ua;
    return (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt);
  });

  const isEmpty = !loading && projects.length === 0;

  return (
    <div className="min-h-screen">
      <div className="py-12 px-8 lg:px-12 space-y-8">
        {/* Section head spans the full content width so the sub paragraph
            can right-align to the screen edge. */}
        <SectionHead
          eyebrow="§ — Workspaces"
          heading={
            <>
              Your <em>projects</em>.
            </>
          }
          sub="Pick a workspace to dive into, or spin up a new one. Cards re-rank by what needs your attention right now."
        />

        {/* Body — capped width, holds banner + cards */}
        <div className="space-y-8 max-w-[1100px]">
          {/* Resume onboarding banner */}
          {incompleteProjectId && (
            <div
              className="border-[1.5px] border-orange bg-orange/10 rounded-card px-5 py-4 flex items-center justify-between"
              role="status"
              aria-label="Resume onboarding banner"
            >
              <div>
                <p className="font-medium text-charcoal">Onboarding incomplete</p>
                <p className="text-sm text-charcoal-soft mt-0.5">
                  You have an unfinished setup for the active project.
                </p>
              </div>
              <Link
                to={resumeStepPath(incompleteProjectId)}
                onClick={() => localStorage.setItem(ACTIVE_PROJECT_KEY, incompleteProjectId)}
                className="ml-4 shrink-0"
                aria-label="Resume onboarding"
              >
                <Button variant="orange" size="sm">
                  Resume onboarding
                </Button>
              </Link>
            </div>
          )}

          {loading && <p className="text-sm text-charcoal-soft font-mono">Loading projects…</p>}

          {error && (
            <p className="text-sm text-rust" role="alert">
              {error}
            </p>
          )}

          {/* Empty state */}
          {isEmpty && (
            <div className="flex flex-col items-center gap-4">
              <div className="w-full max-w-[480px]">
                <CreateProjectCard oversized onClick={() => setDialogOpen(true)} />
              </div>
              <p className="text-sm text-charcoal-soft">
                No projects yet. Spin one up to get started.{' '}
                <Link to="/onboarding" className="underline hover:text-charcoal">
                  Or finish onboarding →
                </Link>
              </p>
            </div>
          )}

          {/* Project card grid */}
          {!isEmpty && !loading && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {sortedProjects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  stats={statsByProject[project.id] ?? 'loading'}
                  isActive={project.id === activeId}
                  onSelect={() => selectProject(project.id)}
                />
              ))}
              {/* Final CTA card */}
              <CreateProjectCard onClick={() => setDialogOpen(true)} />
            </div>
          )}
        </div>
      </div>

      {/* Create project dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="bg-paper border-[1.5px] border-charcoal rounded-card max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="font-serif font-bold text-[20px] [font-variation-settings:'opsz'_20,'SOFT'_50]">
              Create project
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              void handleCreate(e);
            }}
            className="space-y-4 mt-2"
          >
            <div>
              <label
                htmlFor="project-name"
                className="block text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft mb-1.5"
              >
                Name
              </label>
              <input
                id="project-name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="block w-full border-[1.5px] border-charcoal rounded-card bg-cream px-3 py-2 text-sm font-sans focus:outline-none focus:ring-2 focus:ring-orange"
              />
            </div>

            <div>
              <label
                htmlFor="project-timezone"
                className="block text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft mb-1.5"
              >
                Timezone
              </label>
              <select
                id="project-timezone"
                value={newTimezone}
                onChange={(e) => setNewTimezone(e.target.value)}
                className="block w-full border-[1.5px] border-charcoal rounded-card bg-cream px-3 py-2 text-sm font-sans focus:outline-none focus:ring-2 focus:ring-orange"
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            {createError && (
              <p className="text-sm text-rust" role="alert">
                {createError}
              </p>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="secondary" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={creating}
                aria-label="Create project"
              >
                {creating ? 'Creating…' : 'Create project'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Keep formatProjectDate exported for potential reuse in other project sub-routes
export { formatProjectDate };
