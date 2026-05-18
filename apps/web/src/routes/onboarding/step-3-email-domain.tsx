import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { get, revalidate } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Skeleton } from '@/components/ui/skeleton';
import { WizardBackLink, StepDots } from './_wizard-shell';
import { ScreenDomain } from './step-3/screen-domain';
import { ScreenDns } from './step-3/screen-dns';
import { ScreenTrial } from './step-3/screen-trial';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

type Screen = 'domain' | 'dns' | 'trial';

/**
 * Extract the bare host from a homepage URL captured in step 1 so the founder
 * doesn't have to retype it. Strips scheme, port, path, leading `www.`. Returns
 * `null` if the input doesn't parse as a URL or doesn't have a meaningful host.
 */
export function extractDefaultDomain(homepageUrl: string | undefined): string | null {
  if (!homepageUrl) return null;
  try {
    const trimmed = homepageUrl.trim();
    if (!trimmed) return null;
    // URL needs a scheme to parse — prepend https:// if the founder typed a bare host.
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const { hostname } = new URL(withScheme);
    if (!hostname) return null;
    // Drop `www.` so `www.acme.io` → `acme.io` (the founder almost certainly
    // wants to send from the bare apex).
    return hostname.replace(/^www\./i, '');
  } catch {
    return null;
  }
}

export function Step3EmailDomain() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, setStep } = useWizardState(projectId);
  const projectName = state.scratch.projectName ?? '';

  const [screen, setScreen] = useState<Screen>('domain');
  const [emailDomain, setEmailDomain] = useState<EmailDomain | null>(null);
  // `booting` keeps the wizard rendering a neutral skeleton until the mount
  // effect has determined which sub-screen to show. Without this, the
  // founder sees a flash of the 'domain' input form on every page load,
  // even when their domain is already registered + verified — the screen
  // state defaults to 'domain' and only flips after revalidate+get resolve.
  const [booting, setBooting] = useState(true);

  // Pre-fetch the current domain status on mount so a founder who navigated
  // away (e.g. clicked the WizardBackLink to /onboarding/kb and walked back
  // through) lands on the correct sub-screen instead of being forced through
  // the domain-input form again. The screen state machine:
  //   no domain row              → 'domain' (re-register, but already-registered branch handles)
  //   exists, !dkimVerified      → 'dns' (founder is mid-verification)
  //   exists, dkimVerified        → 'trial' (celebration screen)
  //
  // We call POST /revalidate first so Postmark re-checks the DNS records: a
  // founder who tore down the records after first verify gets routed back to
  // the DNS screen instead of seeing a misleading "verified" celebration.
  // revalidate() no-ops on rows that aren't currently verified.
  useEffect(() => {
    if (!projectId) {
      setBooting(false);
      return;
    }
    let cancelled = false;
    void revalidate(projectId)
      .catch(() => undefined)
      .then(() => (cancelled ? null : get(projectId)))
      .then((d) => {
        if (cancelled) return;
        if (d) {
          setEmailDomain(d);
          setScreen(d.dkimVerified ? 'trial' : 'dns');
        }
        setBooting(false);
      })
      .catch(() => {
        // Fresh project — no domain yet, stay on 'domain' screen.
        if (!cancelled) setBooting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  /** Called when domain registration succeeds (POST). */
  function handleDomainRegistered(domain: EmailDomain) {
    setEmailDomain(domain);
    setScreen('dns');
  }

  /**
   * Called when the backend returns "already registered" (domain exists).
   * We re-fetch the current state via GET and proceed to the DNS screen.
   */
  function handleAlreadyRegistered() {
    void get(projectId).then((domain) => {
      if (domain) {
        setEmailDomain(domain);
        setScreen('dns');
      }
    });
  }

  /** Called when DNS poll confirms dkimVerified. */
  function handleDnsVerified() {
    setScreen('trial');
  }

  /**
   * Called by "I'll do this later" — defer DNS verification but advance
   * the wizard so the founder still sees step-4 (Connect & verify) and
   * the wizard ends up marked complete on the review screen.
   */
  function handleLater() {
    localStorage.setItem(ACTIVE_PROJECT_KEY, projectId);
    setStep(3);
    void navigate('/onboarding/connect');
  }

  /** Called when the trial screen's "Continue to next step" is clicked. */
  function handleTrialComplete() {
    // Navigation is handled inside ScreenTrial — nothing to do here
  }

  // Skeleton shown while the mount-effect's revalidate + get round-trip is in
  // flight. The chrome (back link, eyebrow, headline) is byte-identical across
  // all three sub-screens, so we render it for real — only the per-sub-screen
  // bits below (the paragraph caption and the main content card) get skeletoned.
  // Result: no chrome jump when the real screen swaps in; only the paragraph
  // and the main content settle from pulse → text/card.
  if (booting) {
    return (
      <div aria-busy="true" aria-live="polite">
        <div className="mb-8">
          <WizardBackLink to="/onboarding/kb" label="Knowledge base" />
        </div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 03 / 05 — Sending domain
        </Eyebrow>
        <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Mail from <em className="font-fraunces-display-soft italic text-orange">your</em> own
          letterhead.
        </h2>
        {/* Caption — matches the real paragraph dimensions
            (text-base ≈ 16px line-height 1.5 → ~18px; max-w-[540px]). */}
        <div className="mb-8 max-w-[540px] space-y-1.5">
          <Skeleton className="h-[18px] w-full" />
          <Skeleton className="h-[18px] w-[68%]" />
        </div>
        {/* Main content placeholder — matches the average of the three sub-
            screens (form ~280px / dns table ~220px / trial cards ~360px). */}
        <Skeleton className="h-[280px] w-full max-w-[640px] rounded-card" />
        {/* Footer chrome — every sub-screen has a footer with StepDots on the
            left and an action on the right. */}
        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={3} total={5} />
          <div className="ml-auto">
            <Skeleton className="h-[36px] w-[156px] rounded-pill" />
          </div>
        </footer>
      </div>
    );
  }

  switch (screen) {
    case 'domain':
      return (
        <ScreenDomain
          projectId={projectId}
          defaultDomain={extractDefaultDomain(state.scratch.homepageUrl) ?? ''}
          onSuccess={handleDomainRegistered}
          onAlreadyRegistered={handleAlreadyRegistered}
        />
      );

    case 'dns':
      return emailDomain ? (
        <ScreenDns
          projectId={projectId}
          domain={emailDomain}
          onVerified={handleDnsVerified}
          onLater={handleLater}
        />
      ) : null;

    case 'trial':
      return (
        <ScreenTrial
          projectId={projectId}
          projectName={projectName}
          domainName={emailDomain?.name ?? ''}
          onComplete={handleTrialComplete}
        />
      );
  }
}
