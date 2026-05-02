import { useState } from 'react';
import { useNavigate } from 'react-router';
import { get } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { ScreenDomain } from './step-6/screen-domain';
import { ScreenDns } from './step-6/screen-dns';
import { ScreenTrial } from './step-6/screen-trial';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

type Screen = 'domain' | 'dns' | 'trial';

export function Step6EmailDomain() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, setStep } = useWizardState(projectId);
  const projectName = state.scratch.projectName ?? '';

  const [screen, setScreen] = useState<Screen>('domain');
  const [emailDomain, setEmailDomain] = useState<EmailDomain | null>(null);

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
   * the wizard so the founder still sees step-7 (API key) and step-8
   * (test email) and the wizard ends up marked complete.
   *
   * Without setStep(6) here, highestStep stays at 5 and isWizardIncomplete
   * keeps re-routing the founder back into onboarding on every visit.
   */
  function handleLater() {
    localStorage.setItem(ACTIVE_PROJECT_KEY, projectId);
    setStep(6);
    void navigate('/onboarding/api-key');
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
