import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { saveProductFacts, addKbSource } from '@/lib/onboarding-client';
import type { ProductFacts } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const EMPTY_FACTS: ProductFacts = {
  product_name: '',
  value_prop: '',
  tariffs: '',
  features: '',
};

export function Step3Kb() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);

  const [facts, setFacts] = useState<ProductFacts>(state.scratch.productFacts ?? EMPTY_FACTS);
  const [kbUrl, setKbUrl] = useState('');
  const [addingSource, setAddingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceAdded, setSourceAdded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleFactChange(key: keyof ProductFacts, value: string) {
    setFacts((prev) => ({ ...prev, [key]: value }));
  }

  async function handleAddSource() {
    if (!kbUrl.trim()) return;
    setSourceError(null);
    setAddingSource(true);
    try {
      await addKbSource(projectId, kbUrl.trim());
      setKbUrl('');
      setSourceAdded(true);
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Failed to add source');
    } finally {
      setAddingSource(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await saveProductFacts(projectId, facts);
      patchScratch({ productFacts: facts });
      setStep(3);
      await navigate('/onboarding/key-actions');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save product facts');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Product knowledge base</h1>
        <p className="mt-1 text-sm text-gray-500">
          Review and edit your product facts. These ground every generated email.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-6"
        aria-label="Product facts form"
      >
        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <h2 className="text-base font-semibold text-gray-900">Product facts</h2>

          <div>
            <label htmlFor="product-name" className="block text-sm font-medium text-gray-700">
              Product name
            </label>
            <input
              id="product-name"
              type="text"
              value={facts.product_name}
              onChange={(e) => handleFactChange('product_name', e.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Product name"
            />
          </div>

          <div>
            <label htmlFor="value-prop" className="block text-sm font-medium text-gray-700">
              Value proposition
            </label>
            <textarea
              id="value-prop"
              rows={3}
              value={facts.value_prop}
              onChange={(e) => handleFactChange('value_prop', e.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Value proposition"
            />
          </div>

          <div>
            <label htmlFor="tariffs" className="block text-sm font-medium text-gray-700">
              Pricing / plans
            </label>
            <textarea
              id="tariffs"
              rows={3}
              value={facts.tariffs}
              onChange={(e) => handleFactChange('tariffs', e.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Pricing / plans"
            />
          </div>

          <div>
            <label htmlFor="features" className="block text-sm font-medium text-gray-700">
              Key features
            </label>
            <textarea
              id="features"
              rows={3}
              value={facts.features}
              onChange={(e) => handleFactChange('features', e.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Key features"
            />
          </div>
        </div>

        {/* Optional additional KB source */}
        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <h2 className="text-base font-semibold text-gray-900">Additional sources (optional)</h2>
          <p className="text-sm text-gray-500">
            Add documentation pages or blog posts for richer context.
          </p>
          <div className="flex gap-2">
            <input
              id="kb-url"
              type="url"
              value={kbUrl}
              onChange={(e) => setKbUrl(e.target.value)}
              placeholder="https://docs.yourproduct.com/guide"
              className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Knowledge base source URL"
            />
            <button
              type="button"
              onClick={() => {
                void handleAddSource();
              }}
              disabled={addingSource || !kbUrl.trim()}
              className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
              aria-label="Add knowledge base source"
            >
              {addingSource ? 'Adding…' : 'Add'}
            </button>
          </div>
          {sourceError && (
            <p className="text-sm text-red-600" role="alert">
              {sourceError}
            </p>
          )}
          {sourceAdded && (
            <p className="text-sm text-green-600" role="status">
              Source added.
            </p>
          )}
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between">
          <Link to="/onboarding/site-read" className="text-sm text-gray-400 hover:text-gray-600">
            ← Back
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
            aria-label="Save knowledge base and continue"
          >
            {submitting ? 'Saving…' : 'Save & continue'}
          </button>
        </div>
      </form>
    </div>
  );
}
