/**
 * VoiceCampaignConfirmationCard — Stage 4 of the voice campaign
 * pipeline. Renders the parsed proposal, lets the founder edit it,
 * and fires the campaign on confirm.
 *
 * Surface (matches the spec §4):
 *   - Transcript at top (read-only, click to retry → onRetry)
 *   - Audience block (matchExisting → name + member estimate; the
 *     v1 backend rejects newCriteria so we never need to render it)
 *   - Sequence step previews, each expandable to edit subject/body
 *   - "Save as recurring sequence" toggle (default: oneShotInferred)
 *   - "Why?" expandable showing the parser's reasoning verbatim
 *   - Primary CTA "Confirm & queue drafts" + Cancel
 *
 * The card calls `fireVoiceCampaign` on confirm and reports the
 * result to `onComplete` with the sequenceId + draftsCreated counts
 * so the parent surface can render a success card.
 */

import { useState } from 'react';
import {
  fireVoiceCampaign,
  type VoiceCampaignProposal,
  type VoiceCampaignFireResult,
  type VoiceCampaignStep,
} from '@/lib/voice-campaign-client';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';

interface Props {
  projectId: string;
  proposal: VoiceCampaignProposal;
  transcript: string;
  onComplete: (result: VoiceCampaignFireResult) => void;
  onRetry: () => void;
  onCancel: () => void;
}

export function VoiceCampaignConfirmationCard({
  projectId,
  proposal,
  transcript,
  onComplete,
  onRetry,
  onCancel,
}: Props) {
  const [sequenceName, setSequenceName] = useState(proposal.sequence.name);
  const [steps, setSteps] = useState<VoiceCampaignStep[]>(() =>
    proposal.sequence.steps.map((step) => ({ ...step })),
  );
  const [saveAsRecurring, setSaveAsRecurring] = useState(!proposal.oneShotInferred);
  const [showReasoning, setShowReasoning] = useState(false);
  const [expandedStep, setExpandedStep] = useState<number | null>(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matchExisting = proposal.audience.matchExisting;
  const audienceSize = proposal.audience.estimatedSize;

  function updateStep(stepNumber: number, patch: Partial<VoiceCampaignStep>): void {
    setSteps((prev) => prev.map((s) => (s.stepNumber === stepNumber ? { ...s, ...patch } : s)));
  }

  async function handleConfirm(): Promise<void> {
    if (!matchExisting) {
      setError(
        'The AI couldn’t match an existing audience. Pick one in the dropdown above, or try recording again.',
      );
      return;
    }
    if (audienceSize === 0) {
      setError('This audience matches 0 users right now — nothing would send.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await fireVoiceCampaign(projectId, {
        sequenceName,
        audience: { audienceId: matchExisting.audienceId },
        steps,
        oneShot: !saveAsRecurring,
        transcript,
        reasoning: proposal.reasoning,
        confidencePercent: Math.round(proposal.confidence * 100),
      });
      onComplete(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fire the campaign.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card variant="paper" className="p-5 md:p-7 space-y-5">
      <header className="space-y-2">
        <Eyebrow tone="rust" prefix="arrow">
          Confirm your campaign
        </Eyebrow>
        <h3 className="font-serif font-black text-[26px] tracking-[-0.02em] text-charcoal">
          Here’s what the AI heard.
        </h3>
      </header>

      {/* Transcript */}
      <section aria-label="Transcript" className="border-l-[2px] border-rust pl-4">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mb-1">
          Transcript
        </div>
        <p className="text-[14px] text-charcoal italic">“{transcript}”</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 text-[11px] font-mono uppercase tracking-[0.18em] text-rust hover:text-rust/80"
        >
          ✎ Edit &amp; retry
        </button>
      </section>

      {/* Audience */}
      <section
        aria-label="Audience"
        className="border-[1.5px] border-line rounded-card p-4 bg-cream-warm/30"
      >
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mb-2">
          Audience
        </div>
        {matchExisting ? (
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-charcoal">{matchExisting.name}</div>
              <div className="text-[12px] text-charcoal-soft">
                ~{audienceSize} users will receive this
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-rust">
            No existing audience matched. v1 only supports matched audiences — record a different
            prompt or pick one manually.
          </p>
        )}
      </section>

      {/* Sequence */}
      <section aria-label="Sequence">
        <div className="flex items-center justify-between mb-3">
          <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
            Sequence
          </div>
          <input
            type="text"
            value={sequenceName}
            onChange={(e) => setSequenceName(e.target.value)}
            aria-label="Sequence name"
            className="text-[12px] px-3 py-1.5 border-[1.5px] border-line rounded-pill bg-cream-warm/40 text-charcoal max-w-[280px] focus:outline-none focus:border-charcoal"
          />
        </div>
        <ul className="space-y-3">
          {steps.map((step) => {
            const expanded = expandedStep === step.stepNumber - 1;
            return (
              <li
                key={step.stepNumber}
                className="border-[1.5px] border-line rounded-card overflow-hidden"
                data-testid={`voice-step-${step.stepNumber}`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedStep(expanded ? null : step.stepNumber - 1)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-cream-warm/30 hover:bg-cream-warm/60 transition-colors"
                  aria-expanded={expanded}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      aria-hidden="true"
                      className="flex-none w-6 h-6 rounded-full border-[1.5px] border-charcoal bg-rust text-cream grid place-items-center text-[11px] font-mono font-bold"
                    >
                      {step.stepNumber}
                    </span>
                    <span className="truncate">
                      <span className="font-medium text-charcoal">{step.subject}</span>
                      <span className="ml-2 text-[11px] font-mono text-charcoal-soft">
                        {step.delayHours === 0 ? 'now' : `+${step.delayHours}h`}
                      </span>
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-[10px] opacity-60">
                    {expanded ? '▾' : '▸'}
                  </span>
                </button>
                {expanded && (
                  <div className="border-t-[1px] border-line p-4 space-y-3 bg-paper">
                    <label className="block text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
                      Subject
                      <input
                        type="text"
                        value={step.subject}
                        onChange={(e) => updateStep(step.stepNumber, { subject: e.target.value })}
                        aria-label={`Step ${step.stepNumber} subject`}
                        className="mt-1 w-full px-3 py-2 border-[1.5px] border-line rounded-pill bg-cream-warm/40 text-[13px] text-charcoal focus:outline-none focus:border-charcoal"
                      />
                    </label>
                    <label className="block text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
                      Body
                      <textarea
                        rows={5}
                        value={step.body}
                        onChange={(e) => updateStep(step.stepNumber, { body: e.target.value })}
                        aria-label={`Step ${step.stepNumber} body`}
                        className="mt-1 w-full px-3 py-2 border-[1.5px] border-line rounded-card bg-cream-warm/40 text-[13px] text-charcoal focus:outline-none focus:border-charcoal"
                      />
                    </label>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* one_shot toggle */}
      <label
        className="flex items-start gap-3 cursor-pointer"
        aria-label="Save as recurring sequence"
      >
        <input
          type="checkbox"
          checked={saveAsRecurring}
          onChange={(e) => setSaveAsRecurring(e.target.checked)}
          className="mt-1"
        />
        <span className="text-[13px]">
          <span className="font-medium text-charcoal">Save as recurring sequence</span>
          <span className="block text-charcoal-soft">
            Off (default) fires this campaign once and archives it. On keeps catching new matching
            users on the hourly cron tick.
          </span>
        </span>
      </label>

      {/* Why? expandable */}
      <div>
        <button
          type="button"
          onClick={() => setShowReasoning((v) => !v)}
          aria-expanded={showReasoning}
          className="text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal transition-colors"
        >
          {showReasoning ? '▾ Why?' : '▸ Why?'}
        </button>
        {showReasoning && (
          <p className="mt-2 text-[12px] text-charcoal-soft italic max-w-[640px]">
            {proposal.reasoning}
          </p>
        )}
      </div>

      {/* Error */}
      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {/* Actions */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-end pt-3 border-t-[1px] border-line">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="px-4 py-2 rounded-pill text-sm font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={submitting || !matchExisting || audienceSize === 0}
          className="px-5 py-3 border-[1.5px] border-charcoal bg-rust text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-rust/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {submitting ? 'Firing…' : 'Confirm & queue drafts'}
        </button>
      </div>
    </Card>
  );
}
