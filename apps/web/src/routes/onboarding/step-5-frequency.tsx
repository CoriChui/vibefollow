import { useState } from 'react';
import { useNavigate } from 'react-router';
import { updateSettings, type FrequencyPreset } from '@/lib/settings-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { FreqCard } from '@/components/ui/freq-card';
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const FREQUENCY_PRESETS: Array<{
  value: FrequencyPreset;
  name: string;
  frequency: string;
  meta: string;
  description: string;
}> = [
  {
    value: 'conservative',
    name: 'Conservative',
    frequency: '≤ 1 email / week',
    meta: 'per user · 3-day min gap',
    description:
      'Best for low-volume, high-touch B2B. Only the highest-confidence drafts ship; the rest queue for your approval.',
  },
  {
    value: 'balanced',
    name: 'Balanced',
    frequency: '≤ 2 emails / week',
    meta: 'per user · 36-hour min gap',
    description:
      'Recommended starting point. Confidence threshold 0.70. Throttles to 20 sends/hour project-wide, prioritized by engagement.',
  },
  {
    value: 'aggressive',
    name: 'Aggressive',
    frequency: '≤ 4 emails / week',
    meta: 'per user · 12-hour min gap',
    description:
      'For PLG products where speed of nurture matters more than perfect tone. Confidence threshold drops to 0.55.',
  },
];

export function Step5Frequency() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [preset, setPreset] = useState<FrequencyPreset>('balanced');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await updateSettings(projectId, { frequencyPreset: preset });
      setStep(5);
      await navigate('/onboarding/email-domain');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save frequency');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/onboarding/key-actions" label="Key actions" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 05 / 08 — Sending cadence
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        Pick your <em className="font-fraunces-display-soft italic text-orange">tempo.</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        How chatty should your AI Revenue Manager be? You can change this any time. We respect quiet
        hours and per-user fatigue limits regardless.
      </p>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        aria-label="Frequency form"
      >
        {/* 3-column grid, collapses to stacked on mobile */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          {FREQUENCY_PRESETS.map((p) => (
            <FreqCard
              key={p.value}
              name={p.name}
              frequency={p.frequency}
              meta={p.meta}
              description={p.description}
              selected={preset === p.value}
              onClick={() => setPreset(p.value)}
              aria-label={`Frequency preset: ${p.name}`}
            />
          ))}
        </div>

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={5} total={8} />
          <div className="ml-auto flex gap-3 items-center">
            <Button
              variant="orange"
              type="submit"
              disabled={submitting}
              aria-label="Save frequency and continue"
            >
              {submitting ? 'Saving…' : 'Save & continue →'}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
