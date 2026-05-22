import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { createApiKey, listApiKeys } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
 * The key is shown exactly once. Continue is always available — the founder
 * may hand the integration to a developer asynchronously (buyer ≠ installer).
 * When `Continue` is pressed the token is wiped from wizard scratch and the
 * flow advances to step 5 (Review defaults). If no `user_signed_up` event has
 * landed yet, a non-blocking inline note recommends sending one but never
 * gates the button.
 */
export function Step4Connect() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);

  // ── API key state ───────────────────────────────────────────────────────
  // `issuing` starts as `true` so the initial render reflects the in-flight
  // listApiKeys() probe — without this, the auto-advance effect below would
  // fire on mount (token undefined, issuing false) and skip the entire step
  // before the check even runs.
  const [issuing, setIssuing] = useState(true);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [signupVerified, setSignupVerified] = useState(false);
  const token = state.scratch.apiKeyToken;

  // Auto-issue an ingest API key on mount — but only when:
  //   1. there's no plaintext in wizard scratch (the happy reveal-once path), AND
  //   2. the project doesn't already have an active ingest key on the server.
  //
  // The scratch-only guard wasn't enough: handleContinue() clears scratch
  // when the founder leaves step 4, so any return visit to /onboarding/connect
  // re-fired the effect and issued another "Default" key. The Developers
  // settings page then showed N duplicate "Default" keys to the operator.
  useEffect(() => {
    if (token) {
      setIssuing(false);
      return;
    }
    if (!projectId) {
      setIssuing(false);
      return;
    }
    let cancelled = false;
    setIssuing(true);
    void listApiKeys(projectId)
      .then(async (existing) => {
        if (cancelled) return;
        const hasActiveIngest = existing.some(
          (k) => k.keyType === 'ingest' && k.status === 'active',
        );
        if (hasActiveIngest) {
          // Founder already has a working key — no need to issue another.
          // We deliberately do NOT surface the existing key's plaintext
          // because the API only returns it at creation time. They can
          // mint a fresh one from Settings → Developers if they lost it.
          return;
        }
        const key = await createApiKey(projectId, 'Default');
        if (cancelled) return;
        if (key.plaintext) {
          patchScratch({ apiKeyToken: key.plaintext });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setKeyError(err instanceof Error ? err.message : 'Failed to issue API key');
      })
      .finally(() => {
        if (!cancelled) setIssuing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]); // patchScratch is stable

  // Auto-advance: when listApiKeys() finds an active ingest key already
  // exists (founder re-entered the wizard, or a key was created elsewhere
  // e.g. via a script), there's no plaintext to reveal. Without this
  // effect the page would hang on the "Proceeding to the final step…"
  // placeholder forever — its copy promises navigation that nothing
  // actually triggers.
  useEffect(() => {
    if (issuing) return;
    if (keyError) return;
    if (token) return;
    if (!projectId) return;
    setStep(4);
    void navigate('/onboarding/review');
  }, [issuing, keyError, token, projectId, navigate, setStep]);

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

  if (issuing) {
    return (
      <div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 04 / 05 — Connect &amp; verify
        </Eyebrow>
        <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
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
        <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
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
        <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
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
      <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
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
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="api-key-token"
            type="text"
            readOnly
            value={token}
            className="flex-1 font-mono h-11 md:h-10 break-all"
            aria-label="API key token"
          />
          <Button
            type="button"
            variant="default"
            size="touch"
            onClick={() => {
              void handleCopy();
            }}
            aria-label="Copy API key"
          >
            {copied ? 'Copied!' : 'Copy'}
          </Button>
        </div>
        <p className="text-xs text-mustard bg-mustard/10 border border-mustard/30 rounded-card p-3">
          Store this key securely. It grants full access to the ingest API. You can pass it to a
          developer and continue setup in parallel.
        </p>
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
              size="touch"
              onClick={handleContinue}
              aria-label="Continue to review"
            >
              Save &amp; continue →
            </Button>
          </div>
        </div>
        {!signupVerified && (
          <p className="text-xs text-charcoal-soft text-right" data-testid="signup-gate-message">
            We haven&apos;t seen a <code className="font-mono">user_signed_up</code> event yet — you
            can continue and wire it up later from your backend.
          </p>
        )}
      </footer>
    </div>
  );
}
