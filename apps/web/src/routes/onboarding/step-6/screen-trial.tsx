import { useState } from 'react';
import { useNavigate } from 'react-router';
import { sendTestEmail } from '@/lib/settings-client';
import { useWizardState } from '@/lib/use-wizard-state';

interface Props {
  projectId: string;
  domainName: string;
  onComplete: () => void;
}

export function ScreenTrial({ projectId, domainName, onComplete }: Props) {
  const navigate = useNavigate();
  const { setStep } = useWizardState(projectId);

  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleTestSend() {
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

  function handleContinue() {
    setStep(6);
    localStorage.setItem('arm.activeProjectId', projectId);
    void navigate('/onboarding/api-key');
    onComplete();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">
          Verify it works while DNS propagates
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Your DNS records are being verified. In the meantime, we can route test sends through our
          trial subdomain — so you can confirm delivery before your domain goes live.
        </p>
      </div>

      <div className="bg-blue-50 border border-blue-100 rounded-lg px-4 py-3 text-sm text-blue-800">
        Test emails will route via{' '}
        <span className="font-mono font-medium">
          {domainName.split('.')[0]}.send.aifollowups.com
        </span>{' '}
        until your domain verifies. Once verified, this trial mode automatically turns off.
      </div>

      <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
        {sent && (
          <p className="text-sm text-green-700 font-medium" role="status">
            Test email sent — check your inbox.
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
            void handleTestSend();
          }}
          disabled={sending}
          className="rounded-md bg-white border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
          aria-label="Send test email"
        >
          {sending ? 'Sending…' : 'Send test email'}
        </button>

        <p className="text-xs text-gray-400">
          The test email will be sent to your founder email address on file.
        </p>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleContinue}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
          aria-label="Continue to next step"
        >
          Continue to next step
        </button>
      </div>
    </div>
  );
}
