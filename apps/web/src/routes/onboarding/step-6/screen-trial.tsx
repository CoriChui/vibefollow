import { useNavigate } from 'react-router';
import { useWizardState } from '@/lib/use-wizard-state';

interface Props {
  projectId: string;
  domainName: string;
  onComplete: () => void;
}

/**
 * Post-verify celebration screen. Reached after DNS DKIM verifies (cron flips
 * `dkimVerified: true`, which triggers the parent's screen advance). The trial
 * subdomain has been retired by this point — sending now goes from the founder's
 * authenticated domain. Trial test-send UI lives on the DNS screen, not here.
 *
 * Filename is `screen-trial.tsx` for git-history continuity with feature 01;
 * conceptually this is the "verified" screen.
 */
export function ScreenTrial({ projectId, domainName, onComplete }: Props) {
  const navigate = useNavigate();
  const { setStep } = useWizardState(projectId);

  function handleContinue() {
    setStep(6);
    localStorage.setItem('arm.activeProjectId', projectId);
    void navigate('/onboarding/api-key');
    onComplete();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Your domain is verified</h1>
        <p className="mt-1 text-sm text-gray-500">
          DNS records propagated and Postmark confirmed DKIM. Emails now send from{' '}
          <span className="font-mono font-medium">hello@{domainName}</span>.
        </p>
      </div>

      <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-4 space-y-2">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-lg">
            ✓
          </span>
          <span className="text-sm font-semibold text-green-900">DNS verified</span>
        </div>
        <ul className="ml-6 space-y-1 text-sm text-green-800">
          <li>DKIM signature active on outbound mail</li>
          <li>Return-Path bounces routed back to Postmark for tracking</li>
          <li>Trial subdomain retired — your domain is the only sender now</li>
        </ul>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleContinue}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
          aria-label="Continue to next step"
        >
          Continue to next step
        </button>
      </div>
    </div>
  );
}
