import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useWizardState } from '@/lib/use-wizard-state';
import { getSettings, sendTestEmail } from '@/lib/settings-client';
import { parseWebEnv } from '@/lib/env';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StepDots, WizardBackLink } from '../_wizard-shell';

// Resolved at module load. Falls back to the dev default when the env var is
// missing or parseWebEnv throws (covers tests that mock parseWebEnv without
// every field).
const DEV_TRIAL_PARENT = 'send.aifollowups.kaonstudio.uk';
function getTrialParentDomain(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_TRIAL_PARENT_DOMAIN || DEV_TRIAL_PARENT;
  } catch {
    return DEV_TRIAL_PARENT;
  }
}
const TRIAL_PARENT_DOMAIN = getTrialParentDomain();

/** Derives the trial From address from the configured sender local-part.
 *  Mirrors SendOrchestrator.resolveFromAddress — outbound trial mail goes
 *  from `${localPart}@TRIAL_PARENT` (the slug-based plus-addressing was
 *  dropped because the project_id metadata header already carries tenant
 *  attribution). Defaulting to `hello` matches the server-side fallback
 *  when no Setting row exists. */
function buildTrialFromAddress(localPart: string): string {
  return `${localPart}@${TRIAL_PARENT_DOMAIN}`;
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

  // Read the actual sender prefix from Settings so both the celebration text
  // and the trial-period From display reflect what SendOrchestrator will
  // actually use on outbound mail. Defaulting to 'hello' matches the
  // server-side fallback when no Setting row exists.
  const [fromLocalPart, setFromLocalPart] = useState<string>('hello');
  const trialFromAddress = buildTrialFromAddress(fromLocalPart);
  useEffect(() => {
    let cancelled = false;
    void getSettings(projectId)
      .then((s) => {
        if (!cancelled && s.fromLocalPart && s.fromLocalPart.trim()) {
          setFromLocalPart(s.fromLocalPart);
        }
      })
      .catch(() => {
        // Fallback to 'hello' if Settings fetch fails — matches the server-
        // side default in SendOrchestrator.resolveFromAddress.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Brand-preview test send. Renders through the project's default template
  // (when one exists post brand capture / pregenerate) so the founder sees
  // their actual brand-styled email instead of generic boilerplate.
  const [previewSending, setPreviewSending] = useState(false);
  const [previewSent, setPreviewSent] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  async function handlePreviewSend() {
    setPreviewError(null);
    setPreviewSent(false);
    setPreviewSending(true);
    try {
      await sendTestEmail(projectId);
      setPreviewSent(true);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Failed to send preview');
    } finally {
      setPreviewSending(false);
    }
  }

  function handleContinue() {
    setStep(3);
    localStorage.setItem('arm.activeProjectId', projectId);
    void navigate('/onboarding/connect');
    onComplete();
  }

  return (
    <div>
      <div className="mb-2">
        <WizardBackLink to="/onboarding/kb" label="Knowledge base" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 03 / 05 — Sending domain
      </Eyebrow>
      <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Mail from <em className="font-fraunces-display-soft italic text-orange">your</em> own
        letterhead.
      </h2>
      <p className="text-charcoal-soft text-base mb-8 max-w-[540px]">
        DNS records propagated and Postmark confirmed DKIM. Emails now send from{' '}
        <span className="font-mono font-medium">
          {fromLocalPart}@{domainName}
        </span>
        .
      </p>

      <Card variant="warm" className="px-5 py-5 space-y-2 mb-6">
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
            While your domain was being DKIM-verified, the AI Revenue Manager sent from{' '}
            <span className="font-mono">{trialFromAddress}</span>. That trial address has now been
            retired — all future mail goes from your verified domain.
          </li>
        </ul>
      </Card>

      <Card variant="paper" className="px-5 py-5 mb-8">
        <Eyebrow tone="rust" prefix="none">
          See your style
        </Eyebrow>
        <p className="text-sm text-charcoal mt-2 mb-4">
          We've designed an email style for <span className="font-semibold">{projectName}</span>{' '}
          from your homepage. Send a sample to your inbox to preview the actual brand styling,
          fonts, and palette your customers will see.
        </p>
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="default"
            onClick={() => {
              void handlePreviewSend();
            }}
            disabled={previewSending}
            aria-label="Send a sample email to your inbox"
          >
            {previewSending
              ? 'Sending…'
              : previewSent
                ? 'Sent — check your inbox'
                : 'Send a sample to your inbox'}
          </Button>
          {previewError ? (
            <span className="text-xs text-rust" role="alert">
              {previewError}
            </span>
          ) : !previewSent ? (
            <span className="text-xs text-charcoal-soft">
              Preview before any real emails go out
            </span>
          ) : null}
        </div>
      </Card>

      <footer className="flex justify-between items-center pt-6 mt-4 border-t-[1.5px] border-line">
        <StepDots current={3} total={5} />
        <Button
          type="button"
          variant="orange"
          size="touch"
          onClick={handleContinue}
          aria-label="Continue to next step"
        >
          Save & continue →
        </Button>
      </footer>
    </div>
  );
}
