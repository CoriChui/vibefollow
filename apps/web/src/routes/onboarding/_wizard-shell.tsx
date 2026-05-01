import { Link, Outlet, useLocation, useParams } from 'react-router';
import { useWizardState } from '@/lib/use-wizard-state';
import { Card } from '@/components/ui/card';
import { BgOrnament } from '@/components/icons/bg-ornament';
import { cn } from '@/lib/utils';

const STEPS: Array<{ label: string; path: string; number: number }> = [
  { number: 1, label: 'Project', path: '/onboarding/project' },
  { number: 2, label: 'Site', path: '/onboarding/site-read' },
  { number: 3, label: 'Knowledge', path: '/onboarding/kb' },
  { number: 4, label: 'Key Actions', path: '/onboarding/key-actions' },
  { number: 5, label: 'Frequency', path: '/onboarding/frequency' },
  { number: 6, label: 'Email domain', path: '/onboarding/email-domain' },
  { number: 7, label: 'API Key', path: '/onboarding/api-key' },
  { number: 8, label: 'Test Email', path: '/onboarding/test-email' },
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

  const { state } = useWizardState(projectId);
  const currentStep = pathnameToStep(location.pathname);

  return (
    <main className="min-h-screen flex items-center justify-center px-8 py-16">
      <Card
        variant="cream"
        className="w-full max-w-[760px] rounded-card-lg p-10 lg:p-14 relative overflow-hidden"
      >
        <BgOrnament />
        <Outlet context={{ currentStep, highestStep: state.highestStep }} />
      </Card>
    </main>
  );
}
