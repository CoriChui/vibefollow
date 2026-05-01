// Projects index — mid-century hero landing.
// Onboarding redirect + project picker logic preserved verbatim.
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { DateTime } from 'luxon';
import { getProjects, createProject } from '../../lib/auth-client';
import type { Project } from '../../lib/auth-client';
import { getMonthlyUsage, type MonthlyUsage } from '@/lib/usage-client';
import { listDrafts } from '@/lib/drafts-client';
import { listReplies } from '@/lib/replies-client';
import { Eyebrow } from '@/components/ui/eyebrow';
import { StatBlock } from '@/components/ui/stat-block';
import { Button } from '@/components/ui/button';
import { HeroArt } from '@/components/marketing/hero-art';
import { formatDateLong } from '@/lib/date-utils';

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

interface HeroStats {
  draftsQueued: number | null;
  repliesWaiting: number | null;
  emailsSent30d: number | null;
}

// Hero section — two-column mid-century layout
function HeroSection({ projectId }: { projectId: string | null }) {
  const today = formatDateLong();
  const [stats, setStats] = useState<HeroStats>({
    draftsQueued: null,
    repliesWaiting: null,
    emailsSent30d: null,
  });
  const [usage, setUsage] = useState<MonthlyUsage | null>(null);

  useEffect(() => {
    if (!projectId) return;

    // Fetch pending drafts count
    void listDrafts(projectId, { status: 'pending', limit: 1 })
      .then((res) => {
        setStats((prev) => ({ ...prev, draftsQueued: res.meta.pagination.total }));
      })
      .catch(() => {
        /* silently leave as null */
      });

    // Fetch replies count
    void listReplies(projectId, { limit: 1 })
      .then((res) => {
        setStats((prev) => ({ ...prev, repliesWaiting: res.meta.pagination.total }));
      })
      .catch(() => {
        /* silently leave as null */
      });

    // Fetch monthly usage for 30-day sent count
    void getMonthlyUsage(projectId)
      .then((data) => {
        setUsage(data);
        setStats((prev) => ({ ...prev, emailsSent30d: data.emailsSent }));
      })
      .catch(() => {
        /* silently leave as null */
      });
  }, [projectId]);

  const fmt = (n: number | null) => (n === null ? '—' : String(n));

  const heroSub = projectId
    ? `${fmt(stats.draftsQueued)} drafts queued for review. ${fmt(stats.repliesWaiting)} replies waiting on your tone.`
    : 'Select a project below to get started.';

  return (
    <section className="pt-12 pb-16 px-8 lg:px-12">
      <div
        className="grid gap-12 items-center"
        style={{ gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr)' }}
      >
        {/* Left: text */}
        <div className="space-y-6 max-w-[520px]">
          <Eyebrow tone="rust" prefix="rule">
            {today}
          </Eyebrow>

          <h1
            className="font-serif font-bold leading-none tracking-[-0.02em] font-fraunces-display-soft"
            style={{ fontSize: '78px' }}
          >
            Your{' '}
            <em className="italic text-orange font-fraunces-display-soft not-italic">autonomous</em>
            <br />
            revenue
            <br />
            manager.
          </h1>

          <p className="text-[18px] text-charcoal-soft leading-[1.55] max-w-[420px]">{heroSub}</p>

          {/* Stat blocks — 30-day sent, reply rate (—), pipeline influenced (—) */}
          <div className="flex gap-8 pt-4">
            <StatBlock value={fmt(stats.emailsSent30d)} label="Sent · 30 days" />
            <StatBlock value={usage ? `${usage.repliesReceived}` : '—'} label="Replies · MTD" />
            <StatBlock value="—" label="Pipeline influenced" />
          </div>
        </div>

        {/* Right: atomic art */}
        <div className="hidden lg:flex items-center justify-center" style={{ minHeight: '360px' }}>
          <HeroArt />
        </div>
      </div>
    </section>
  );
}

export function ProjectsPicker() {
  const navigate = useNavigate();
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
      await fetchProjects();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  }

  if (!loading && redirectToOnboarding) {
    return <Navigate to="/onboarding/project" replace />;
  }

  const incompleteProjectId = activeId && isWizardIncomplete(activeId) ? activeId : null;

  return (
    <div className="min-h-screen">
      {/* Hero */}
      <HeroSection projectId={activeId} />

      <div className="px-8 lg:px-12 pb-16 space-y-8 max-w-4xl">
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

        {/* Project list */}
        {projects.length > 0 && (
          <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
            {/* Header row */}
            <div
              className="grid px-5 py-3 bg-cream-warm border-b-[1.5px] border-charcoal text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft"
              style={{ gridTemplateColumns: '1fr 80px 120px 120px' }}
            >
              <span>Project</span>
              <span>Status</span>
              <span>Timezone</span>
              <span>Created</span>
            </div>

            {projects.map((project, i) => (
              <button
                key={project.id}
                type="button"
                onClick={() => selectProject(project.id)}
                className={[
                  'w-full text-left grid px-5 py-4 items-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange',
                  i < projects.length - 1 ? 'border-b-[1.5px] border-line' : '',
                  activeId === project.id ? 'bg-cream-warm' : 'hover:bg-cream',
                ].join(' ')}
                style={{ gridTemplateColumns: '1fr 80px 120px 120px' }}
              >
                <span className="flex items-center gap-3">
                  {activeId === project.id && (
                    <span className="w-1.5 h-1.5 rounded-full bg-orange flex-none" />
                  )}
                  <span className="font-medium text-charcoal">{project.name}</span>
                </span>
                <span className="font-mono text-[11px] text-charcoal-soft">{project.status}</span>
                <span className="font-mono text-[12px] text-charcoal-soft">{project.timezone}</span>
                <span className="font-mono text-[12px] text-charcoal-soft">
                  {formatProjectDate(project.createdAt)}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Create project */}
        <div className="border-[1.5px] border-charcoal rounded-card p-6 space-y-5">
          <p className="font-serif font-bold text-[20px] [font-variation-settings:'opsz'_20,'SOFT'_50]">
            Create project
          </p>
          <form
            onSubmit={(e) => {
              void handleCreate(e);
            }}
            className="space-y-4"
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

            <Button type="submit" variant="primary" disabled={creating} aria-label="Create project">
              {creating ? 'Creating…' : 'Create project'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
