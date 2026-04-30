import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { autoImportProductFacts } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

export function Step2SiteRead() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);

  // Pre-populate from previously-entered URL in wizard scratch so navigating back
  // through onboarding doesn't drop the founder's input.
  const [url, setUrl] = useState(state.scratch.homepageUrl ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setError(null);
    setSubmitting(true);

    try {
      const facts = await autoImportProductFacts(projectId, url.trim());
      patchScratch({ homepageUrl: url.trim(), productFacts: facts });
      setStep(2);
      await navigate('/onboarding/kb');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Auto-import failed. Try entering facts manually.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleSkip() {
    patchScratch({ homepageUrl: url.trim() });
    setStep(2);
    void navigate('/onboarding/kb');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Import from your website</h1>
        <p className="mt-1 text-sm text-gray-500">
          Enter your homepage URL and we&apos;ll extract your product information automatically.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="bg-white rounded-lg border border-gray-200 p-6 space-y-4"
        aria-label="Site import form"
      >
        <div>
          <label htmlFor="homepage-url" className="block text-sm font-medium text-gray-700">
            Homepage URL
          </label>
          <input
            id="homepage-url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://yourproduct.com"
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            aria-label="Homepage URL"
          />
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center gap-4">
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
            aria-label="Import from website"
          >
            {submitting ? 'Importing…' : 'Import from website'}
          </button>

          <button
            type="button"
            onClick={handleSkip}
            className="text-sm text-gray-500 hover:text-gray-700 underline"
            aria-label="Skip auto-import"
          >
            Skip auto-import
          </button>
        </div>
      </form>

      <div className="text-right">
        <Link to="/onboarding/project" className="text-sm text-gray-400 hover:text-gray-600">
          ← Back
        </Link>
      </div>
    </div>
  );
}
