import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { sendTestEmail } from '@/lib/settings-client';
import { get } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { useWizardState } from '@/lib/use-wizard-state';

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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Send a test email</h1>
        <p className="mt-1 text-sm text-gray-500">
          Verify your email domain is working by sending a test email to your account address. Once
          successful, you&apos;ll be taken to your queue.
        </p>
      </div>

      <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
        {sent && (
          <p className="text-sm text-green-700 font-medium" role="status">
            {buildSuccessMessage()}
          </p>
        )}

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={() => {
            void handleSend();
          }}
          disabled={sending}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
          aria-label="Send test email"
        >
          {sending ? 'Sending…' : 'Send test email'}
        </button>

        <p className="text-xs text-gray-400">
          The test email will be sent to the founder email address on file.
        </p>
      </div>

      <div className="flex items-center justify-between">
        <Link to="/onboarding/api-key" className="text-sm text-gray-400 hover:text-gray-600">
          ← Back
        </Link>
        <button
          type="button"
          onClick={handleComplete}
          className="text-sm text-gray-500 hover:text-gray-700 underline"
          aria-label="Skip test email and go to dashboard"
        >
          Skip &amp; go to dashboard
        </button>
      </div>
    </div>
  );
}
