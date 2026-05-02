import { useNavigate } from 'react-router';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StepDots } from '../_wizard-shell';

const TRIAL_PARENT_DOMAIN = 'send.aifollowups.kaonstudio.uk';

/** Derives the plus-addressed trial From address from a project name.
 *  Mirrors the server-side slugify + plus-addressing in SendOrchestrator. */
function buildTrialFromAddress(projectName: string): string {
  const slug = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return `hello+${slug}@${TRIAL_PARENT_DOMAIN}`;
}

interface Props {
  projectId: string;
  projectName: string;
  domainName: string;
  onComplete: () => void;
}

/**
 * Post-verify celebration screen. Reached after DNS DKIM verifies (cron flips
 * `dkimVerified: true`, which triggers the parent's screen advance). The trial
 * address auto-routes back to us — sending now goes from the founder's
 * authenticated domain.
 *
 * Filename is `screen-trial.tsx` for git-history continuity with feature 01;
 * conceptually this is the "verified" screen.
 */
export function ScreenTrial({ projectId, projectName, domainName, onComplete }: Props) {
  const navigate = useNavigate();
  const { setStep } = useWizardState(projectId);

  const trialFromAddress = buildTrialFromAddress(projectName);

  function handleContinue() {
    setStep(6);
    localStorage.setItem('arm.activeProjectId', projectId);
    void navigate('/onboarding/api-key');
    onComplete();
  }

  return (
    <div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 06 / 08 — Sending domain
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Mail from <em className="font-fraunces-display-soft italic text-orange">your</em> own
        letterhead.
      </h2>
      <p className="text-charcoal-soft text-base mb-8 max-w-[540px]">
        DNS records propagated and Postmark confirmed DKIM. Emails now send from{' '}
        <span className="font-mono font-medium">hello@{domainName}</span>.
      </p>

      <Card variant="warm" className="px-5 py-5 space-y-2 mb-8">
        <Eyebrow tone="teal" prefix="none">
          Trial address retired
        </Eyebrow>
        <div className="flex items-center gap-2 mt-2">
          <span aria-hidden="true" className="text-teal-deep text-lg">
            ✓
          </span>
          <span className="text-sm font-semibold text-charcoal">DNS verified</span>
        </div>
        <ul className="ml-6 space-y-1 text-sm text-charcoal-soft">
          <li>DKIM signature active on outbound mail</li>
          <li>Return-Path bounces routed back to Postmark for tracking</li>
          <li>
            While your domain DKIM-verified, the AI Revenue Manager sent from{' '}
            <span className="font-mono">{trialFromAddress}</span>. This trial address auto-routes
            back to us now that your domain is verified.
          </li>
        </ul>
      </Card>

      <footer className="flex justify-between items-center pt-6 mt-4 border-t-[1.5px] border-line">
        <StepDots current={6} total={8} />
        <Button
          type="button"
          variant="orange"
          onClick={handleContinue}
          aria-label="Continue to next step"
        >
          Save & continue →
        </Button>
      </footer>
    </div>
  );
}
