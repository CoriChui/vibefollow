import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { createApiKey } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

export function Step7ApiKey() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);

  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  // The API key token — either from scratch (if user navigated back) or freshly issued
  const token = state.scratch.apiKeyToken;

  // Auto-issue on mount if no token yet
  useEffect(() => {
    if (token) return;

    setIssuing(true);
    createApiKey(projectId, 'Default')
      .then((key) => {
        // The api returns the full key as `plaintext` on creation (shown once); the
        // type marks it optional because subsequent reads only return the prefix/last4.
        if (key.plaintext) {
          patchScratch({ apiKeyToken: key.plaintext });
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to issue API key');
      })
      .finally(() => {
        setIssuing(false);
      });
  }, [projectId]); // patchScratch is stable (useCallback)

  async function handleCopy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      // Fallback: select and hope the user copies manually
      setCopied(true);
    }
  }

  function handleConfirm() {
    // Wipe the token from scratch — shown ONCE
    patchScratch({ apiKeyToken: undefined });
    setConfirmed(true);
    setStep(7);
    void navigate('/onboarding/test-email');
  }

  if (issuing) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-gray-900">Issuing API key…</h1>
        <p className="text-sm text-gray-500">Please wait.</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-gray-900">API key</h1>
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
        <Link to="/onboarding/email-domain" className="text-sm text-gray-400 hover:text-gray-600">
          ← Back
        </Link>
      </div>
    );
  }

  if (confirmed || !token) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-gray-900">API key</h1>
        <p className="text-sm text-gray-500">
          Your API key was issued. Proceeding to the final step…
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Your API key</h1>
        <p className="mt-1 text-sm text-gray-500">
          This key is shown <strong>exactly once</strong>. Copy it now — you cannot retrieve it
          after dismissing this screen.
        </p>
      </div>

      <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
        <div>
          <label htmlFor="api-key-token" className="block text-sm font-medium text-gray-700 mb-2">
            API key
          </label>
          <div className="flex gap-2">
            <input
              id="api-key-token"
              type="text"
              readOnly
              value={token}
              className="flex-1 rounded-md border border-gray-300 bg-gray-50 px-3 py-2 text-sm font-mono focus:outline-none"
              aria-label="API key token"
            />
            <button
              type="button"
              onClick={() => {
                void handleCopy();
              }}
              className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
              aria-label="Copy API key"
            >
              {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>
        </div>

        <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded p-3">
          Store this key securely. It grants full access to the ingest API.
        </p>

        <button
          type="button"
          onClick={handleConfirm}
          disabled={!copied}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
          aria-label="Confirm API key copied"
        >
          I&apos;ve copied it — continue
        </button>
        {!copied && (
          <p className="text-xs text-gray-400">Copy the key first to enable this button.</p>
        )}
      </div>

      <div className="text-right">
        <Link to="/onboarding/email-domain" className="text-sm text-gray-400 hover:text-gray-600">
          ← Back
        </Link>
      </div>
    </div>
  );
}
