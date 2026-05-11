import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { get } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { useWizardState } from '@/lib/use-wizard-state';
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

  // Pre-fetch the current domain status on mount so a founder who navigated
  // away (e.g. clicked the WizardBackLink to /onboarding/kb and walked back
  // through) lands on the correct sub-screen instead of being forced through
  // the domain-input form again. The screen state machine:
  //   no domain row              → 'domain' (re-register, but already-registered branch handles)
  //   exists, !dkimVerified      → 'dns' (founder is mid-verification)
  //   exists, dkimVerified        → 'trial' (celebration screen)
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void get(projectId)
      .then((d) => {
        if (cancelled || !d) return;
        setEmailDomain(d);
        setScreen(d.dkimVerified ? 'trial' : 'dns');
      })
      .catch(() => {
        // Fresh project — no domain yet, stay on 'domain' screen.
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
