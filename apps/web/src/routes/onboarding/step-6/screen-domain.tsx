import { useState } from 'react';
import { register } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StepDots, WizardBackLink } from '../_wizard-shell';

const FQDN_REGEX = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;

interface Props {
  projectId: string;
  onSuccess: (domain: EmailDomain) => void;
  onAlreadyRegistered: () => void;
}

export function ScreenDomain({ projectId, onSuccess, onAlreadyRegistered }: Props) {
  const [domain, setDomain] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  function validate(value: string): boolean {
    if (!value.trim()) {
      setValidationError('Sending domain is required.');
      return false;
    }
    if (!FQDN_REGEX.test(value.trim())) {
      setValidationError('Enter a valid domain, e.g. acme.io');
      return false;
    }
    setValidationError(null);
    return true;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setApiError(null);

    if (!validate(domain)) return;

    setSubmitting(true);
    try {
      const result = await register(projectId, { domain: domain.trim().toLowerCase() });
      onSuccess(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to register domain';
      if (
        message.includes('already registered') ||
        (err instanceof Error && err.message.toLowerCase().includes('already'))
      ) {
        onAlreadyRegistered();
      } else {
        setApiError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/frequency" label="Frequency" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 06 / 08 — Sending domain
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Mail from <em className="font-fraunces-display-soft italic text-orange">your</em> own
        letterhead.
      </h2>
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        Enter the domain you&apos;ll send emails from. We&apos;ll generate the DNS records you need
        to add.
      </p>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
        aria-label="Domain registration form"
      >
        <div>
          <label htmlFor="sending-domain" className="block text-sm font-medium text-charcoal mb-1">
            Sending domain
          </label>
          <Input
            id="sending-domain"
            type="text"
            value={domain}
            onChange={(e) => {
              setDomain(e.target.value);
              if (validationError) validate(e.target.value);
            }}
            placeholder="acme.io"
            aria-label="Sending domain"
            aria-describedby={validationError ? 'domain-error' : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          {validationError && (
            <p id="domain-error" className="mt-1 text-xs text-rust" role="alert">
              {validationError}
            </p>
          )}
        </div>

        <p className="text-xs text-charcoal-soft">
          Use your company domain (e.g. <span className="font-mono">acme.io</span>). Emails will be
          sent from <span className="font-mono">hello@&lt;domain&gt;</span>.
        </p>

        {apiError && (
          <p className="text-sm text-rust" role="alert">
            {apiError}
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={6} total={8} />
          <div className="ml-auto flex gap-3 items-center">
            <Button
              variant="orange"
              type="submit"
              disabled={submitting}
              aria-label="Register domain and continue"
            >
              {submitting ? 'Registering…' : 'Save & continue →'}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
