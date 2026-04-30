import { useState } from 'react';
import { register } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';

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
      // 409 is modelled as the "already registered" code from the backend. However, the
      // backend currently returns 400 with code=domain_already_registered. Handle both.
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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Email domain</h1>
        <p className="mt-1 text-sm text-gray-500">
          Enter the domain you&apos;ll send emails from. We&apos;ll generate the DNS records you
          need to add.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
        aria-label="Domain registration form"
      >
        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <div>
            <label htmlFor="sending-domain" className="block text-sm font-medium text-gray-700">
              Sending domain
            </label>
            <input
              id="sending-domain"
              type="text"
              value={domain}
              onChange={(e) => {
                setDomain(e.target.value);
                if (validationError) validate(e.target.value);
              }}
              placeholder="acme.io"
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Sending domain"
              aria-describedby={validationError ? 'domain-error' : undefined}
              autoComplete="off"
              spellCheck={false}
            />
            {validationError && (
              <p id="domain-error" className="mt-1 text-xs text-red-600" role="alert">
                {validationError}
              </p>
            )}
          </div>

          <p className="text-xs text-gray-400">
            Use your company domain (e.g. <span className="font-mono">acme.io</span>). Emails will
            be sent from <span className="font-mono">hello@&lt;domain&gt;</span>.
          </p>
        </div>

        {apiError && (
          <p className="text-sm text-red-600" role="alert">
            {apiError}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
            aria-label="Register domain and continue"
          >
            {submitting ? 'Registering…' : 'Continue'}
          </button>
        </div>
      </form>
    </div>
  );
}
