import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { saveProductFacts, addKbSource, fetchProductFacts } from '@/lib/onboarding-client';
import type { ProductFacts } from '@/lib/onboarding-client';
import { useWizardState, type WizardUploadedFile } from '@/lib/use-wizard-state';
import { useImportStatus } from '@/lib/hooks/import-status';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { StepDots, WizardBackLink } from './_wizard-shell';
import { DocumentUpload } from '@/components/knowledge-base/document-upload';
import { ExtractionReview } from '@/components/knowledge-base/extraction-review';
import type { ExtractionResult } from '@/lib/kb-upload-client';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const EMPTY_FACTS: ProductFacts = {
  product_name: '',
  value_prop: '',
  tariffs: [],
  features: [],
};

/**
 * Serialise ProductFacts arrays to a human-editable multi-line string and back.
 * tariffs: each entry is "name: price — summary" (price optional).
 * features: each entry is "name — summary".
 */
function tariffsToText(tariffs: ProductFacts['tariffs']): string {
  return tariffs
    .map((t) => (t.price ? `${t.name}: ${t.price} — ${t.summary}` : `${t.name} — ${t.summary}`))
    .join('\n');
}

function featuresToText(features: ProductFacts['features']): string {
  return features.map((f) => `${f.name} — ${f.summary}`).join('\n');
}

function textToTariffs(text: string): ProductFacts['tariffs'] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const dashIdx = line.indexOf(' — ');
      if (dashIdx === -1) return { name: line, summary: '' };
      const left = line.slice(0, dashIdx).trim();
      const summary = line.slice(dashIdx + 3).trim();
      // Check for "name: price" format
      const colonIdx = left.indexOf(':');
      if (colonIdx !== -1) {
        return {
          name: left.slice(0, colonIdx).trim(),
          price: left.slice(colonIdx + 1).trim(),
          summary,
        };
      }
      return { name: left, summary };
    });
}

function textToFeatures(text: string): ProductFacts['features'] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const dashIdx = line.indexOf(' — ');
      if (dashIdx === -1) return { name: line, summary: '' };
      return { name: line.slice(0, dashIdx).trim(), summary: line.slice(dashIdx + 3).trim() };
    });
}

export function Step2Kb() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);
  const importStatus = useImportStatus(projectId);
  const status = importStatus.data?.status;

  const [facts, setFacts] = useState<ProductFacts>(state.scratch.productFacts ?? EMPTY_FACTS);
  // Text-area buffers for the structured array fields
  const [tariffsText, setTariffsText] = useState(() => tariffsToText(facts.tariffs));
  const [featuresText, setFeaturesText] = useState(() => featuresToText(facts.features));

  const [kbUrl, setKbUrl] = useState('');
  const [addingSource, setAddingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceAdded, setSourceAdded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pendingExtraction, setPendingExtraction] = useState<ExtractionResult | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<WizardUploadedFile[]>(
    state.scratch.uploadedFiles ?? [],
  );

  // Persist uploadedFiles to wizard scratch so the list survives a page refresh.
  // patchScratch is stable (memoised in useWizardState), so it is safe to omit from deps.
  useEffect(() => {
    patchScratch({ uploadedFiles });
  }, [uploadedFiles]);

  // Hydration from the API when localStorage scratch is empty. Happens when
  // the founder reaches step 2 in a session that didn't run step 1's
  // auto-import — e.g. cleared storage, different device, refresh after
  // already completing step 1. The DB has the data; we just need to read it.
  // 404 → leave the form empty (auto-import was never run).
  //
  // Re-runs when the async import status flips (e.g. running → ready): a
  // founder who clicks Continue on the reveal before the import finishes gets
  // a 404 here, then a populated form once the import lands seconds later. The
  // scratchHasFacts guard keeps re-runs idempotent (skipped once the form has
  // content), and the poll hook stops on terminal states so this adds at most
  // a few re-runs.
  useEffect(() => {
    if (!projectId) return;
    const scratchHasFacts =
      facts.product_name.trim() !== '' ||
      facts.value_prop.trim() !== '' ||
      facts.tariffs.length > 0 ||
      facts.features.length > 0;
    if (scratchHasFacts) return;

    let cancelled = false;
    void fetchProductFacts(projectId)
      .then((persisted) => {
        if (cancelled || !persisted) return;
        setFacts(persisted);
        setTariffsText(tariffsToText(persisted.tariffs));
        setFeaturesText(featuresToText(persisted.features));
        patchScratch({ productFacts: persisted });
      })
      .catch(() => {
        // Network/auth blips — leave the form empty rather than blocking the
        // founder. They can still type by hand.
      });
    return () => {
      cancelled = true;
    };
    // Deps: project id + import status. Re-running on a status flip lets a
    // founder who outran the import recover once it finishes. patchScratch is
    // memoised by useWizardState; facts is read at run time but guarded by
    // scratchHasFacts so a re-run never clobbers user edits.
  }, [projectId, status]);

  function handleFactChange(key: 'product_name' | 'value_prop', value: string) {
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

  // Mirror UpdateProductFactsDto's @MinLength(1) on `product_name` and
  // `value_prop`. Tariffs + features are required arrays in the DTO but
  // can be empty (no @ArrayMinSize). Without this client-side check, an
  // empty submit silently 400s — the backend error message ("product_name
  // must be longer than or equal to 1 characters") is technical and the
  // founder has no idea what went wrong before the request fired.
  const formInvalidReason: string | null = (() => {
    if (!facts.product_name.trim()) return 'Add a product name before continuing.';
    if (!facts.value_prop.trim()) return 'Add a value proposition before continuing.';
    return null;
  })();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (formInvalidReason) {
      setError(formInvalidReason);
      return;
    }
    setSubmitting(true);
    try {
      const merged: ProductFacts = {
        ...facts,
        tariffs: textToTariffs(tariffsText),
        features: textToFeatures(featuresText),
      };
      await saveProductFacts(projectId, merged);
      patchScratch({ productFacts: merged });
      setStep(2);
      await navigate('/onboarding/email-domain');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save product facts');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/project" label="Project" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 02 / 05 — Knowledge base
      </Eyebrow>
      <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Feed it your <em className="font-fraunces-display-soft italic text-orange">house style.</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        Drop in PDFs, URLs, or pasted notes. The AI cites these when it writes — never invents what
        isn&apos;t here.
      </p>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-6"
        aria-label="Product facts form"
      >
        {/* — Documents subsection — */}
        <div className="space-y-4">
          <Eyebrow tone="rust" prefix="arrow">
            Documents
          </Eyebrow>
          <h3 className="font-serif font-bold text-[22px] text-charcoal [font-variation-settings:'opsz'_22,'SOFT'_50]">
            Upload PDFs, docs, and notes
          </h3>
          <p className="text-[13px] text-charcoal-soft leading-relaxed">
            We&apos;ll extract the text and let you confirm what to keep.
          </p>

          {pendingExtraction ? (
            <ExtractionReview
              extraction={pendingExtraction}
              projectId={projectId}
              onCommitted={(result) => {
                setUploadedFiles((prev) => [
                  ...prev,
                  {
                    filename: result.filename,
                    chunksCreated: result.chunksCreated,
                    ingestedAt: new Date().toISOString(),
                  },
                ]);
                setPendingExtraction(null);
              }}
              onCancel={() => setPendingExtraction(null)}
            />
          ) : (
            <DocumentUpload projectId={projectId} onExtracted={setPendingExtraction} />
          )}

          {uploadedFiles.length > 0 && (
            <ul className="space-y-2 pt-2">
              {uploadedFiles.map((f, i) => (
                <li key={i} className="flex items-center gap-2 text-sm">
                  <span className="text-teal-deep">✓</span>
                  <span className="font-medium text-charcoal">{f.filename}</span>
                  <span className="text-charcoal-soft">·</span>
                  <span className="font-mono text-[11px] text-charcoal-soft">
                    {f.chunksCreated} chunks
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <label htmlFor="product-name" className="block text-sm font-medium text-charcoal mb-1">
              Product name
            </label>
            <Input
              id="product-name"
              type="text"
              value={facts.product_name}
              onChange={(e) => handleFactChange('product_name', e.target.value)}
              autoComplete="organization"
              className="h-11 md:h-10"
              aria-label="Product name"
            />
          </div>

          <div>
            <label htmlFor="value-prop" className="block text-sm font-medium text-charcoal mb-1">
              Value proposition
            </label>
            <Textarea
              id="value-prop"
              rows={3}
              value={facts.value_prop}
              onChange={(e) => handleFactChange('value_prop', e.target.value)}
              className="min-h-[120px] md:min-h-[96px]"
              aria-label="Value proposition"
            />
          </div>

          <div>
            <label htmlFor="tariffs" className="block text-sm font-medium text-charcoal mb-1">
              Pricing / plans{' '}
              <span className="font-normal text-charcoal-soft">
                (one per line: Name: Price — Summary)
              </span>
            </label>
            <Textarea
              id="tariffs"
              rows={3}
              value={tariffsText}
              onChange={(e) => setTariffsText(e.target.value)}
              className="min-h-[120px] md:min-h-[96px]"
              aria-label="Pricing / plans"
              placeholder={'Starter: $9/mo — Core features&#10;Pro: $29/mo — Unlimited usage'}
            />
          </div>

          <div>
            <label htmlFor="features" className="block text-sm font-medium text-charcoal mb-1">
              Key features{' '}
              <span className="font-normal text-charcoal-soft">(one per line: Name — Summary)</span>
            </label>
            <Textarea
              id="features"
              rows={3}
              value={featuresText}
              onChange={(e) => setFeaturesText(e.target.value)}
              className="min-h-[120px] md:min-h-[96px]"
              aria-label="Key features"
              placeholder={
                'AI emails — Personalized lifecycle emails&#10;Analytics — Engagement dashboard'
              }
            />
          </div>
        </div>

        {/* Optional additional KB source */}
        <div className="space-y-4">
          <p className="text-sm font-medium text-charcoal">Additional sources (optional)</p>
          <p className="text-sm text-charcoal-soft">
            Add documentation pages or blog posts for richer context.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="kb-url"
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="url"
              spellCheck={false}
              value={kbUrl}
              onChange={(e) => setKbUrl(e.target.value)}
              placeholder="https://docs.yourproduct.com/guide"
              className="flex-1 h-11 md:h-10"
              aria-label="Knowledge base source URL"
            />
            <Button
              type="button"
              variant="default"
              size="touch"
              onClick={() => {
                void handleAddSource();
              }}
              disabled={addingSource || !kbUrl.trim()}
              aria-label="Add knowledge base source"
            >
              {addingSource ? 'Adding…' : 'Add'}
            </Button>
          </div>
          {sourceError && (
            <p className="text-sm text-rust" role="alert">
              {sourceError}
            </p>
          )}
          {sourceAdded && (
            <p className="text-sm text-teal" role="status">
              Source added.
            </p>
          )}
        </div>

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={2} total={5} />
          <div className="ml-auto flex gap-3 items-center">
            <Button
              variant="orange"
              size="touch"
              type="submit"
              disabled={submitting || formInvalidReason !== null}
              aria-label="Save knowledge base and continue"
              title={formInvalidReason ?? undefined}
            >
              {submitting ? 'Saving…' : 'Save & continue →'}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
