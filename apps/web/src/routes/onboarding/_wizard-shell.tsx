import { useEffect } from 'react';
import { Link, Navigate, Outlet, useLocation, useParams } from 'react-router';
import { useWizardState } from '@/lib/use-wizard-state';
import { Card } from '@/components/ui/card';
import { BgOrnament } from '@/components/icons/bg-ornament';
import { cn } from '@/lib/utils';

const STEPS: Array<{ label: string; path: string; number: number }> = [
  { number: 1, label: 'Project', path: '/onboarding/project' },
  { number: 2, label: 'Preview', path: '/onboarding/reveal' },
  { number: 3, label: 'Knowledge', path: '/onboarding/kb' },
  { number: 4, label: 'Email domain', path: '/onboarding/email-domain' },
  { number: 5, label: 'Connect', path: '/onboarding/connect' },
  { number: 6, label: 'Review', path: '/onboarding/review' },
  { number: 7, label: 'Import users', path: '/onboarding/import' },
];

/** Map a URL pathname to a 1-based step number (0 if unknown) */
function pathnameToStep(pathname: string): number {
  const step = STEPS.find((s) => pathname.startsWith(s.path));
  return step ? step.number : 0;
}

/** Row of step-indicator dots.
 *  current: active step pill (22×8 orange).
 *  done: 8×8 charcoal circles (settled, finished).
 *  future: 8×8 cream-deep circles with line-strong border (dormant).
 *
 *  Teal is intentionally NOT used here — it's reserved for workspace
 *  identity (avatar, illustrations). Three-state signal hierarchy:
 *  cream-deep → orange → charcoal.
 */
export function WizardBackLink({ to, label = 'Back' }: { to: string; label?: string }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 text-sm text-charcoal-soft hover:text-charcoal underline-offset-4 hover:underline transition-colors"
      aria-label={`Back to ${label}`}
    >
      ← {label}
    </Link>
  );
}

export function StepDots({ current, total }: { current: number; total: number }) {
  return (
    <div className="flex items-center gap-[6px]">
      {Array.from({ length: total }, (_, i) => {
        const n = i + 1;
        const isDone = n < current;
        const isCurrent = n === current;
        return (
          <span
            key={n}
            className={cn(
              'inline-block',
              isCurrent
                ? 'w-[22px] h-[8px] bg-orange border-orange-deep rounded-[4px]'
                : isDone
                  ? 'w-[8px] h-[8px] rounded-full bg-charcoal border-charcoal'
                  : 'w-[8px] h-[8px] rounded-full bg-cream-deep border border-line-strong',
            )}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );
}

export function WizardShell() {
  const location = useLocation();
  const params = useParams<{ projectId?: string }>();
  const projectId = params.projectId ?? localStorage.getItem('arm.activeProjectId') ?? '';

  // Hard-guard against a missing project context. If the founder deep-links
  // into an onboarding step (e.g. /onboarding/email-domain) without an active
  // project — most often after manually clearing localStorage or arriving via
  // a stale bookmark — fall back to the project picker instead of letting each
  // step's API call silently 400 with an opaque "uuid is expected" error.
  // Step 1 (`/onboarding/project`) is exempt because it CREATES the project
  // and works with an empty projectId.
  const isProjectCreateStep = location.pathname.startsWith('/onboarding/project');
  if (!projectId && !isProjectCreateStep) {
    return <Navigate to="/projects" replace />;
  }

  const { state } = useWizardState(projectId);
  const currentStep = pathnameToStep(location.pathname);

  // Server-side onboarding (2026-05-26): if `arm.activeProjectId`
  // points at a project that no longer exists for this founder, the
  // hook surfaces `projectMissing=true`. Clear the stale pointer and
  // bounce to /projects so the founder can pick or create a project
  // instead of staring at an opaque "Project not found" error.
  useEffect(() => {
    if (state.projectMissing && projectId) {
      try {
        localStorage.removeItem('arm.activeProjectId');
      } catch {
        // Storage unavailable — the redirect alone unblocks the founder.
      }
    }
  }, [state.projectMissing, projectId]);
  if (state.projectMissing) {
    return <Navigate to="/projects" replace />;
  }

  return (
    <main
      className="min-h-[100dvh] flex items-start md:items-center justify-center px-3 md:px-8 py-6 md:py-16"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <Card
        variant="cream"
        className="w-full max-w-[760px] rounded-card-lg p-5 md:p-10 lg:p-14 relative overflow-hidden"
      >
        <BgOrnament />
        <Outlet context={{ currentStep, highestStep: state.highestStep }} />
      </Card>
    </main>
  );
}
