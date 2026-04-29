import { Link, Outlet, useLocation, useParams } from 'react-router';
import { useWizardState } from '@/lib/use-wizard-state';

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

export function WizardShell() {
  const location = useLocation();
  // projectId is stored in search or localStorage — read from params if present
  const params = useParams<{ projectId?: string }>();
  const projectId = params.projectId ?? localStorage.getItem('arm.activeProjectId') ?? '';

  const { state } = useWizardState(projectId);
  const currentStep = pathnameToStep(location.pathname);

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header with step indicator */}
      <header className="bg-white border-b border-gray-200 px-4 py-4">
        <div className="max-w-3xl mx-auto">
          <div className="flex items-center gap-1 sm:gap-2">
            {STEPS.map((step) => {
              const isCompleted = step.number < currentStep || state.highestStep >= step.number;
              const isCurrent = step.number === currentStep;
              const canNavigateTo = state.highestStep >= step.number;

              const className = [
                'flex items-center gap-1 text-xs font-medium transition-colors',
                isCurrent ? 'text-blue-700' : isCompleted ? 'text-green-700' : 'text-gray-400',
              ].join(' ');

              const stepContent = (
                <>
                  <span
                    className={[
                      'flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold flex-shrink-0',
                      isCurrent
                        ? 'bg-blue-600 text-white'
                        : isCompleted
                          ? 'bg-green-100 text-green-700'
                          : 'bg-gray-100 text-gray-400',
                    ].join(' ')}
                    aria-label={`Step ${step.number}: ${step.label}`}
                  >
                    {step.number}
                  </span>
                  <span className="hidden sm:inline">{step.label}</span>
                </>
              );

              return (
                <div key={step.number} className="flex items-center gap-1">
                  {canNavigateTo && !isCurrent ? (
                    <Link
                      to={step.path}
                      className={className}
                      aria-label={`Go to step ${step.number}: ${step.label}`}
                      aria-current={isCurrent ? 'step' : undefined}
                    >
                      {stepContent}
                    </Link>
                  ) : (
                    <span
                      className={className}
                      aria-current={isCurrent ? 'step' : undefined}
                      aria-label={`Step ${step.number}: ${step.label}${!canNavigateTo ? ' (not yet reached)' : ''}`}
                    >
                      {stepContent}
                    </span>
                  )}
                  {step.number < STEPS.length && (
                    <span className="text-gray-300 mx-0.5" aria-hidden="true">
                      /
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </header>

      {/* Step content */}
      <main className="max-w-3xl mx-auto px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
