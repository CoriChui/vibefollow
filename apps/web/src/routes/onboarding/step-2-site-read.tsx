import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { autoImportProductFacts } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AtomMark } from '@/components/icons/atom-mark';
import { StepDots, WizardBackLink } from './_wizard-shell';

const IMPORT_CAPTIONS = [
  'Reading your homepage…',
  'Skimming the hero…',
  'Finding pricing…',
  'Pulling features…',
  'Almost there…',
];

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

export function Step2SiteRead() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { state, patchScratch, setStep } = useWizardState(projectId);

  const [url, setUrl] = useState(state.scratch.homepageUrl ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captionIndex, setCaptionIndex] = useState(0);

  // Cycle the loading caption every ~2.5s while importing — gives the founder
  // a sense of progress without exposing real backend stages we don't track.
  useEffect(() => {
    if (!submitting) {
      setCaptionIndex(0);
      return;
    }
    const id = setInterval(() => {
      setCaptionIndex((i) => Math.min(i + 1, IMPORT_CAPTIONS.length - 1));
    }, 2500);
    return () => clearInterval(id);
  }, [submitting]);

  /**
   * Accept bare domains ("startclaw.ai") in addition to full URLs. The browser's
   * native type=url validation requires a protocol; founders shouldn't have to
   * know that. Prepend https:// when missing.
   */
  function normalizeUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const normalized = normalizeUrl(url);
    if (!normalized) return;
    setError(null);
    setSubmitting(true);

    try {
      const facts = await autoImportProductFacts(projectId, normalized);
      patchScratch({ homepageUrl: normalized, productFacts: facts });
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
    patchScratch({ homepageUrl: normalizeUrl(url) });
    setStep(2);
    void navigate('/onboarding/kb');
  }

  return (
    <div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 02 / 08 — Site read
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Tell us where to <em className="font-fraunces-display-soft italic text-orange">look</em>.
      </h2>
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        We&apos;ll skim your homepage and pricing to ground the AI in your real positioning. You can
        edit anything we get wrong.
      </p>

      {submitting ? (
        <div
          className="flex flex-col items-center text-center py-10"
          role="status"
          aria-live="polite"
        >
          <AtomMark size={88} animated className="mb-8" />
          <p
            key={captionIndex}
            className="font-serif text-[22px] text-charcoal [font-variation-settings:'opsz'_22,'SOFT'_30] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500"
          >
            {IMPORT_CAPTIONS[captionIndex]}
          </p>
          <p className="mt-3 text-[12px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
            Reading {normalizeUrl(url).replace(/^https?:\/\//, '')}
          </p>

          <footer className="flex items-center w-full pt-8 mt-10 border-t-[1.5px] border-line">
            <StepDots current={2} total={8} />
            <div className="ml-auto flex gap-3 items-center">
              <WizardBackLink to="/onboarding/project" label="Project" />
              <button
                type="button"
                onClick={handleSkip}
                className="text-sm text-charcoal-soft hover:text-charcoal underline"
                aria-label="Skip auto-import"
              >
                Skip auto-import →
              </button>
            </div>
          </footer>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4"
          aria-label="Site import form"
        >
          <div>
            <label htmlFor="homepage-url" className="block text-sm font-medium text-charcoal mb-1">
              Homepage URL
            </label>
            <Input
              id="homepage-url"
              type="text"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="yourproduct.com"
              aria-label="Homepage URL"
            />
          </div>

          {error && (
            <p className="text-sm text-rust" role="alert">
              {error}
            </p>
          )}

          <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
            <StepDots current={2} total={8} />
            <div className="ml-auto flex gap-3 items-center">
              <WizardBackLink to="/onboarding/project" label="Project" />
              <button
                type="button"
                onClick={handleSkip}
                className="text-sm text-charcoal-soft hover:text-charcoal underline"
                aria-label="Skip auto-import"
              >
                Skip auto-import
              </button>
              <Button variant="orange" type="submit" aria-label="Import from website">
                Save & continue →
              </Button>
            </div>
          </footer>
        </form>
      )}
    </div>
  );
}
