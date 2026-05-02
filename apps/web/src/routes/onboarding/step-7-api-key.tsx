import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { createApiKey } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { StepDots, WizardBackLink } from './_wizard-shell';
import { EventVerificationPanel } from '@/components/onboarding/event-verification-panel';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

export function Step7ApiKey() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);

  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [signupVerified, setSignupVerified] = useState(false);

  // The API key token — either from scratch (if user navigated back) or freshly issued
  const token = state.scratch.apiKeyToken;

  // Auto-issue on mount if no token yet
  useEffect(() => {
    if (token) return;

    setIssuing(true);
    createApiKey(projectId, 'Default')
      .then((key) => {
        // The api returns the full key as `plaintext` on creation (shown once); the
        // type marks it optional because subsequent reads only return the prefix/last4.
        if (key.plaintext) {
          patchScratch({ apiKeyToken: key.plaintext });
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to issue API key');
      })
      .finally(() => {
        setIssuing(false);
      });
  }, [projectId]); // patchScratch is stable (useCallback)

  async function handleCopy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      // Fallback: select and hope the user copies manually
      setCopied(true);
    }
  }

  function handleConfirm() {
    // Wipe the token from scratch — shown ONCE
    patchScratch({ apiKeyToken: undefined });
    setConfirmed(true);
    setStep(7);
    void navigate('/onboarding/test-email');
  }

  function handleVerifyLater() {
    // Set deferred-verification flag — banner in /projects/queue is feature 09
    // TODO(feature-09): check arm.signupVerificationDeferred.<projectId> in queue.tsx and show banner
    localStorage.setItem(`arm.signupVerificationDeferred.${projectId}`, 'true');
    patchScratch({ apiKeyToken: undefined });
    setStep(7);
    void navigate('/onboarding/test-email');
  }

  if (issuing) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 07 / 08 — API key
        </Eyebrow>
        <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Wire it into your{' '}
          <em className="font-fraunces-display-soft italic text-orange">backend.</em>
        </h2>
        <p className="text-charcoal-soft text-base">Issuing your API key…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 07 / 08 — API key
        </Eyebrow>
        <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Wire it into your{' '}
          <em className="font-fraunces-display-soft italic text-orange">backend.</em>
        </h2>
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      </div>
    );
  }

  if (confirmed || !token) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 07 / 08 — API key
        </Eyebrow>
        <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Wire it into your{' '}
          <em className="font-fraunces-display-soft italic text-orange">backend.</em>
        </h2>
        <p className="text-charcoal-soft text-base">
          Your API key was issued. Proceeding to the final step…
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/email-domain" label="Email domain" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 07 / 08 — API key
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Wire it into your <em className="font-fraunces-display-soft italic text-orange">backend</em>
        .
      </h2>
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        Two endpoints, one secret. This key is shown <strong>exactly once</strong> — copy it now.
      </p>

      <div className="space-y-4">
        <div>
          <label htmlFor="api-key-token" className="block text-sm font-medium text-charcoal mb-2">
            API key
          </label>
          <div className="flex gap-2">
            <input
              id="api-key-token"
              type="text"
              readOnly
              value={token}
              className="flex-1 rounded-card border border-charcoal bg-paper px-3 py-2 text-sm font-mono focus:outline-none"
              aria-label="API key token"
            />
            <Button
              type="button"
              variant="default"
              onClick={() => {
                void handleCopy();
              }}
              aria-label="Copy API key"
            >
              {copied ? 'Copied!' : 'Copy'}
            </Button>
          </div>
        </div>

        <p className="text-xs text-mustard bg-mustard/10 border border-mustard/30 rounded-card p-3">
          Store this key securely. It grants full access to the ingest API.
        </p>

        {!copied && (
          <p className="text-xs text-charcoal-soft">Copy the key first to enable this button.</p>
        )}
      </div>

      {/* Live event verification panel */}
      <div className="mt-8">
        <EventVerificationPanel
          projectId={projectId}
          apiKey={token}
          onSignupSeen={() => setSignupVerified(true)}
        />
      </div>

      <footer className="flex flex-col gap-3 pt-6 mt-8 border-t-[1.5px] border-line">
        <div className="flex items-center">
          <StepDots current={7} total={8} />
          <div className="ml-auto flex gap-3 items-center">
            <Button
              type="button"
              variant="orange"
              onClick={handleConfirm}
              disabled={!copied || !signupVerified}
              aria-label="Save and continue"
            >
              Save &amp; continue →
            </Button>
          </div>
        </div>
        {!signupVerified && copied && (
          <p className="text-xs text-charcoal-soft text-right" data-testid="signup-gate-message">
            Send a <code className="font-mono">user_signed_up</code> event from your backend to
            continue, or use the link below to verify later.
          </p>
        )}
        <div className="text-right">
          <button
            type="button"
            onClick={handleVerifyLater}
            className="text-xs text-charcoal-soft underline hover:text-charcoal"
            aria-label="Verify later"
            data-testid="verify-later-link"
          >
            I&apos;ll verify later
          </button>
        </div>
      </footer>
    </div>
  );
}
