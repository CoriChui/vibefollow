// Projects — portfolio card grid with operational health stats.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DateTime } from 'luxon';
import { PLAN_LIMITS } from '@ai-revenue-manager/shared';
import { getProjects } from '../../lib/auth-client';
import type { Project } from '../../lib/auth-client';
import { useAuth } from '@/lib/auth-context';
import { fetchProjectStats } from '@/lib/projects-stats-client';
import type { ProjectStats } from '@/lib/projects-stats-client';
import { SectionHead } from '@/components/ui/section-head';
import { Button } from '@/components/ui/button';
import { ProjectCard } from '@/components/projects/project-card';
import { CreateProjectCard } from '@/components/projects/create-project-card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { deriveInitials } from '@/components/dashboard-layout';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

/**
 * Return true if the wizard hasn't completed for a project.
 *
 * Flipped 2026-05-26 (founder bug report): default to FALSE when
 * localStorage has no marker. The previous "missing means incomplete"
 * default was correct in theory but wrong in practice — founders who
 * came back from a new device, cleared their cache, or simply lost
 * scratch state were repeatedly thrown back into onboarding even
 * though their project had been live for weeks. The cost of the new
 * default (a freshly-cleared founder briefly seeing an empty dashboard
 * for a project that genuinely was mid-onboarding) is much smaller
 * than the cost of pestering returning founders.
 *
 * A project is "incomplete" only when localStorage explicitly records
 * highestStep < 5. Missing or unparsable scratch is treated as
 * "complete enough to land on the dashboard."
 */
/**
 * Server-side onboarding-progress check (2026-05-26 refactor away from
 * per-device localStorage scratch). The projects list response now
 * carries `onboardingCompletedStep` on every row; we just read it.
 * Missing field (legacy backfill) is treated as complete — same
 * conservative default as before; pestering a returning founder is
 * worse than rarely under-showing the wizard.
 */
function isWizardIncompleteForProject(project: Project): boolean {
  const step = project.onboardingCompletedStep;
  if (typeof step !== 'number') return false;
  return step < 5;
}

/** Resume route based on server `onboardingCompletedStep`. */
function resumeStepPathForProject(project: Project): string {
  const nextStep = (project.onboardingCompletedStep ?? 0) + 1;
  const paths: Record<number, string> = {
    1: '/onboarding/project',
    2: '/onboarding/kb',
    3: '/onboarding/email-domain',
    4: '/onboarding/connect',
    5: '/onboarding/review',
  };
  return paths[nextStep] ?? '/onboarding/project';
}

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

  async function doFetchProjects() {
    setLoading(true);
    setError(null);
    try {
      const data = await getProjects();
      // Zero-projects path: skip the picker entirely and send the founder
      // straight into onboarding step 1. Step 1 owns the same name + timezone
      // form the picker dialog used to host, so there's no value in a separate
      // "create project" modal here.
      if (data.length === 0) {
        void navigate('/onboarding/project', { replace: true });
        return;
      }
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
    // Route based on server-side onboarding state. The Project row's
    // `onboardingCompletedStep` (0..5) decides whether to resume the
    // wizard or land on the workspace dashboard.
    const project = projects.find((p) => p.id === id);
    if (project && isWizardIncompleteForProject(project)) {
      void navigate(resumeStepPathForProject(project));
    } else {
      void navigate('/projects/dashboard');
    }
  }

  const incompleteProject =
    activeId !== null ? (projects.find((p) => p.id === activeId) ?? null) : null;
  const incompleteProjectId =
    incompleteProject && isWizardIncompleteForProject(incompleteProject) ? activeId : null;

  // Sort projects by urgency desc, tiebreak by most-recent activity
  const sortedProjects = [...projects].sort((a, b) => {
    const ua = projectUrgency(statsByProject[a.id] ?? 'loading');
    const ub = projectUrgency(statsByProject[b.id] ?? 'loading');
    if (ub !== ua) return ub - ua;
    return (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt);
  });

  // Per-plan project cap. Enterprise (Infinity) → null → never at-cap.
  const projectsLimit = useMemo(() => {
    if (!founder) return null;
    const cap = PLAN_LIMITS[founder.plan].projects;
    return Number.isFinite(cap) ? cap : null;
  }, [founder]);
  const atProjectCap = projectsLimit !== null && sortedProjects.length >= projectsLimit;

  return (
    <div className="min-h-[100dvh]">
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
          eyebrow="Workspaces"
          heading={
            <>
              Your <em>projects</em>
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
                to={resumeStepPathForProject(incompleteProject!)}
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

          {/* Project card grid. The zero-projects case never reaches this
              render path — doFetchProjects redirects to /onboarding/project
              before we get here, so there's no empty-state UI to author. */}
          {!loading && (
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
              {/* Final CTA card — routes to onboarding step 1 with ?new=1 so
                  the wizard knows this is an additional-project creation and
                  ignores the dashboard's currently-active project.

                  When the founder is at their per-plan project cap, replace
                  the create CTA with an Upgrade CTA that points to billing.
                  Server-side ProjectsService.create also enforces this with
                  402 'project_limit_reached' — this is a UX nicety so the
                  founder doesn't get an error after clicking Create. */}
              {atProjectCap ? (
                <CreateProjectCard
                  label={`Upgrade for more projects (${sortedProjects.length}/${projectsLimit})`}
                  onClick={() => void navigate('/projects/billing')}
                />
              ) : (
                <CreateProjectCard onClick={() => void navigate('/onboarding/project?new=1')} />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Keep formatProjectDate exported for potential reuse in other project sub-routes
export { formatProjectDate };
