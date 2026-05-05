import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { createApiKey } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { StepDots, WizardBackLink } from './_wizard-shell';
import { EventVerificationPanel } from '@/components/onboarding/event-verification-panel';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

/**
 * Step 4 of the 5-step onboarding flow — API-key reveal + live
 * `user_signed_up` event verification (legacy step 7).
 *
 * The outbound test-email button lives on step 3 (sending domain) where it
 * uses the trial subdomain to prove deliverability before DNS is verified —
 * keeping it there avoids duplication and lets step 4 focus on the backend-
 * integration proof.
 *
 * The key is shown exactly once. After "Continue" (only enabled once the
 * founder has copied it AND a `user_signed_up` event has been seen), the
 * token is wiped from wizard scratch and the flow advances to step 5
 * (Review defaults).
 */
export function Step4Connect() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);

  // ── API key state ───────────────────────────────────────────────────────
  const [issuing, setIssuing] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [signupVerified, setSignupVerified] = useState(false);
  const token = state.scratch.apiKeyToken;

  // Auto-issue the API key on mount (only when there isn't one in scratch).
  useEffect(() => {
    if (token) return;
    setIssuing(true);
    createApiKey(projectId, 'Default')
      .then((key) => {
        if (key.plaintext) {
          patchScratch({ apiKeyToken: key.plaintext });
        }
      })
      .catch((err) => {
        setKeyError(err instanceof Error ? err.message : 'Failed to issue API key');
      })
      .finally(() => setIssuing(false));
  }, [projectId]); // patchScratch is stable

  async function handleCopy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(true);
    }
  }

  function handleContinue() {
    patchScratch({ apiKeyToken: undefined });
    setStep(4);
    void navigate('/onboarding/review');
  }

  function handleVerifyLater() {
    localStorage.setItem(`arm.signupVerificationDeferred.${projectId}`, 'true');
    patchScratch({ apiKeyToken: undefined });
    setStep(4);
    void navigate('/onboarding/review');
  }

  if (issuing) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 04 / 05 — Connect &amp; verify
        </Eyebrow>
        <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Wire it into your{' '}
          <em className="font-fraunces-display-soft italic text-orange">backend.</em>
        </h2>
        <p className="text-charcoal-soft text-base">Issuing your API key…</p>
      </div>
    );
  }

  if (keyError) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 04 / 05 — Connect &amp; verify
        </Eyebrow>
        <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Wire it into your{' '}
          <em className="font-fraunces-display-soft italic text-orange">backend.</em>
        </h2>
        <p className="text-sm text-rust" role="alert">
          {keyError}
        </p>
      </div>
    );
  }

  if (!token) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 04 / 05 — Connect &amp; verify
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
        Step 04 / 05 — Connect &amp; verify
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Wire it into your <em className="font-fraunces-display-soft italic text-orange">backend</em>
        .
      </h2>
      <p className="text-charcoal-soft text-base mb-10 max-w-[540px]">
        Two endpoints, one secret. This key is shown <strong>exactly once</strong> — copy it now,
        then trigger a real event from your backend so we can confirm the wiring.
      </p>

      {/* ── API key reveal ─────────────────────────────────────────────── */}
      <div className="space-y-3">
        <label htmlFor="api-key-token" className="block text-sm font-medium text-charcoal">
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
        <p className="text-xs text-mustard bg-mustard/10 border border-mustard/30 rounded-card p-3">
          Store this key securely. It grants full access to the ingest API.
        </p>
        {!copied && (
          <p className="text-xs text-charcoal-soft">Copy the key first to enable continuing.</p>
        )}
      </div>

      {/* ── Live event verification ────────────────────────────────────── */}
      <div className="mt-8">
        <EventVerificationPanel
          projectId={projectId}
          apiKey={token}
          onSignupSeen={() => setSignupVerified(true)}
        />
      </div>

      <footer className="flex flex-col gap-3 pt-6 mt-8 border-t-[1.5px] border-line">
        <div className="flex items-center">
          <StepDots current={4} total={5} />
          <div className="ml-auto flex gap-3 items-center">
            <Button
              type="button"
              variant="orange"
              onClick={handleContinue}
              disabled={!copied || !signupVerified}
              aria-label="Continue to review"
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
