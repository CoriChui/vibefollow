// Projects — portfolio card grid with operational health stats.
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DateTime } from 'luxon';
import { getProjects, createProject } from '../../lib/auth-client';
import type { Project } from '../../lib/auth-client';
import { useAuth } from '@/lib/auth-context';
import { fetchProjectStats } from '@/lib/projects-stats-client';
import type { ProjectStats } from '@/lib/projects-stats-client';
import { SectionHead } from '@/components/ui/section-head';
import { Button } from '@/components/ui/button';
import { ProjectCard } from '@/components/projects/project-card';
import { CreateProjectCard } from '@/components/projects/create-project-card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { deriveInitials } from '@/components/dashboard-layout';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const ONBOARDING_KEY_PREFIX = 'arm.onboarding.';

/**
 * Return true if the wizard hasn't completed for a project.
 *
 * Default to TRUE when localStorage has no marker — without server-side
 * confirmation, a missing marker is treated as "needs onboarding" rather
 * than "completed". The cost is a one-time extra trip through the wizard
 * for projects that finished setup on another browser; the alternative
 * (dumping a fresh project into an empty dashboard) is the worse UX.
 *
 * A project is "complete" only when localStorage explicitly records
 * highestStep === 5 (the wizard writes this on the final step).
 */
function isWizardIncomplete(projectId: string): boolean {
  try {
    const raw = localStorage.getItem(`${ONBOARDING_KEY_PREFIX}${projectId}`);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { highestStep?: number };
    return !(typeof parsed.highestStep === 'number' && parsed.highestStep >= 5);
  } catch {
    return true;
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
      1: '/onboarding/kb',
      2: '/onboarding/email-domain',
      3: '/onboarding/connect',
      4: '/onboarding/review',
      5: '/onboarding/review',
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

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded project card grid: 2 columns, each card matches the real
// ProjectCard chrome (paper bg, 1.5px charcoal border, p-8 lg:p-10, min-h 260px,
// 32px serif heading, status Pill, 4-column stats grid).

function ProjectCardSkeleton() {
  return (
    <div className="relative bg-paper border-[1.5px] border-line rounded-card p-8 lg:p-10 min-h-[260px]">
      <div className="mb-7 space-y-2">
        <Skeleton className="h-[32px] w-3/5" />
        <Skeleton className="h-[22px] w-20 rounded-pill" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-7 w-12" />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ProjectsGridSkeleton() {
  return (
    <div
      className="grid grid-cols-1 md:grid-cols-2 gap-6"
      aria-busy="true"
      aria-label="Loading projects"
    >
      {Array.from({ length: 2 }).map((_, i) => (
        <ProjectCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function ProjectsPicker() {
  const navigate = useNavigate();
  const { founder, logout } = useAuth();
  const userName = founder?.name ?? founder?.email ?? null;
  const userInitials = founder ? deriveInitials(founder.name, founder.email) : '?';

  async function handleLogout() {
    await logout();
    void navigate('/auth/login', { replace: true });
  }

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
    // Route based on onboarding state: incomplete (or never started) → resume
    // the wizard at the right step; otherwise land on the single-page workspace
    // (R16 — /projects/dashboard composes queue + inbox + metrics, /queue
    // remains reachable via the dashboard's "View all" link).
    if (isWizardIncomplete(id)) {
      void navigate(resumeStepPath(id));
    } else {
      void navigate('/projects/dashboard');
    }
  }

  // useRef guard against rapid-fire submits — React state updates are batched,
  // so a fast Enter-keyrepeat or double-click can fire handleCreate multiple
  // times before `creating=true` re-renders the form's disabled button.
  // The ref flip is synchronous and stops the duplicate before the API hit.
  const creatingRef = React.useRef(false);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreateError(null);
    setCreating(true);
    try {
      const newProject = await createProject({ name: newName, timezone: newTimezone });
      // Activate the new project, mark the wizard as incomplete (highestStep:0),
      // and send the founder straight to onboarding. The marker is what makes
      // a later click on the project card from the picker land back on the
      // wizard at the right step instead of dumping them into an empty queue.
      localStorage.setItem(ACTIVE_PROJECT_KEY, newProject.id);
      // Seed the wizard with scratch fields so step-1 prefills the project
      // name + timezone from what the founder just typed in this dialog
      // (instead of showing an empty placeholder).
      localStorage.setItem(
        `${ONBOARDING_KEY_PREFIX}${newProject.id}`,
        JSON.stringify({
          highestStep: 0,
          scratch: {
            projectName: newProject.name,
            projectTimezone: newProject.timezone,
          },
        }),
      );
      setNewName('');
      setNewTimezone('UTC');
      setDialogOpen(false);
      void navigate('/onboarding/project');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
      creatingRef.current = false;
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
      {/* Account pill — pinned top-right so the founder can switch accounts
          or sign out from the otherwise sidebar-less projects picker. */}
      <div className="absolute top-4 right-4 lg:top-6 lg:right-8 z-10">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Account menu"
              className="flex items-center gap-2 px-2 py-1.5 rounded-pill border-[1.5px] border-charcoal bg-cream-warm hover:bg-cream-deep transition-colors"
            >
              <span className="w-7 h-7 rounded-full bg-teal grid place-items-center font-serif text-cream font-bold text-[12px] flex-none">
                {userInitials}
              </span>
              <span className="text-[12px] text-charcoal truncate max-w-[160px]">
                {userName ?? 'Account'}
              </span>
              <span className="text-[10px] opacity-60" aria-hidden="true">
                ▾
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void handleLogout()}>Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="py-12 px-8 lg:px-12 space-y-8">
        {/* Section head spans the full content width so the sub paragraph
            can right-align to the screen edge. */}
        <SectionHead
          eyebrow="§ — Workspaces"
          heading={
            <>
              Your <em>projects.</em>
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

          {loading && <ProjectsGridSkeleton />}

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
              <Input
                id="project-name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor="project-timezone"
                className="block text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft mb-1.5"
              >
                Timezone
              </label>
              <Select value={newTimezone} onValueChange={setNewTimezone}>
                <SelectTrigger id="project-timezone" aria-label="Timezone">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIMEZONES.map((tz) => (
                    <SelectItem key={tz} value={tz}>
                      {tz}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
