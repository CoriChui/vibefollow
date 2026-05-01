import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { sendTestEmail } from '@/lib/settings-client';
import { get } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

export function Step8TestEmail() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [domain, setDomain] = useState<EmailDomain | null>(null);

  useEffect(() => {
    if (!projectId) return;
    void get(projectId).then((d) => {
      setDomain(d);
    });
  }, [projectId]);

  function buildSuccessMessage(): string {
    if (!domain) return 'Test email sent successfully.';
    if (domain.dkimVerified) {
      return `Your domain is live — emails are now sending from hello@${domain.name}.`;
    }
    if (domain.transientSendActive) {
      return 'Test sent via the trial subdomain. Once your DNS verifies, real sends will use your domain.';
    }
    return 'Test email sent successfully.';
  }

  async function handleSend() {
    setError(null);
    setSending(true);
    try {
      await sendTestEmail(projectId);
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send test email');
    } finally {
      setSending(false);
    }
  }

  function handleComplete() {
    setStep(8);
    localStorage.setItem(ACTIVE_PROJECT_KEY, projectId);
    void navigate('/projects/queue');
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/api-key" label="API key" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 08 / 08 — Send a test
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Send one to <em className="font-fraunces-display-soft italic text-orange">yourself.</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        We&apos;ll fire a real draft against this address so you can see what your customers will
        receive.
      </p>

      <div className="space-y-4">
        {sent && (
          <p className="text-sm text-teal-deep font-medium" role="status">
            {buildSuccessMessage()}
          </p>
        )}

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        <Button
          type="button"
          variant="default"
          onClick={() => {
            void handleSend();
          }}
          disabled={sending}
          aria-label="Send test email"
        >
          {sending ? 'Sending…' : 'Send test email'}
        </Button>

        <p className="text-xs text-charcoal-soft">
          The test email will be sent to the founder email address on file.
        </p>
      </div>

      <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
        <StepDots current={8} total={8} />
        <div className="ml-auto flex gap-3 items-center">
          <button
            type="button"
            onClick={handleComplete}
            className="text-sm text-charcoal-soft hover:text-charcoal underline"
            aria-label="Skip test email and go to dashboard"
          >
            Skip &amp; go to dashboard
          </button>
          <Button
            type="button"
            variant="orange"
            onClick={handleComplete}
            aria-label="Go to dashboard"
          >
            Go to dashboard →
          </Button>
        </div>
      </footer>
    </div>
  );
}
