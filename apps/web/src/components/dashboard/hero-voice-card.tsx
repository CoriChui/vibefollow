/**
 * HeroVoiceCard — single-card voice campaign flow on the chat-first
 * dashboard. Replaces the multi-modal flow (hero → modal → mic-in-modal
 * → parse → confirmation) with a single in-place state machine driven
 * by hold-to-talk on the mic:
 *
 *   hero         — default state; prompt cycles every 6s
 *   recording    — press-and-hold the mic; live timer + interim transcript
 *   transcribing — release; SSE stream returns the final transcript
 *   parsing      — Claude parses; spinner state
 *   confirm      — VoiceCampaignConfirmationCard renders inline
 *   success      — confirmation card morphs to "X drafts queued"
 *
 * Low-confidence (< 0.4) inputs auto-route to the chat dock with the
 * transcript pre-submitted — no error screen, no extra click. The
 * founder either gets a campaign confirmation (correctly recognised
 * as a brief) or sees the AI answer their question in the chat (the
 * transcript was a question, not a brief).
 *
 * No modal. No focus-ring battle. Press, speak, release.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useChatLauncher } from '@/lib/chat-launcher';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { MicIcon } from '@/components/ui/mic-icon';
import { useVoiceRecording } from '@/hooks/useVoiceRecording';
import {
  fireVoiceCampaign,
  parseVoiceCampaign,
  type VoiceCampaignFireResult,
  type VoiceCampaignProposal,
  type VoiceCampaignStep,
} from '@/lib/voice-campaign-client';

const SUGGESTED_PROMPTS: readonly string[] = [
  'Send a re-engagement to dormant trial users',
  'Notify users who haven’t activated in 7 days',
  'Re-onboard users who churned this week',
  'Voice me a one-off campaign in under a minute',
];

const ROTATION_INTERVAL_MS = 6000;
const LOW_CONFIDENCE_THRESHOLD = 0.4;

interface Props {
  /** When set, the press-and-hold mic drives the voice-campaign flow.
   *  Without it (e.g. on a non-project route) the mic falls back to
   *  opening the chat dock. */
  projectId?: string;
}

type Stage =
  | { kind: 'hero' }
  | { kind: 'transcribing' | 'parsing'; transcript?: string }
  | { kind: 'confirm'; transcript: string; proposal: VoiceCampaignProposal }
  | { kind: 'success'; result: VoiceCampaignFireResult }
  | { kind: 'error'; message: string; transcript?: string };

export function HeroVoiceCard({ projectId }: Props = {}) {
  const { openChat, submit } = useChatLauncher();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [stage, setStage] = useState<Stage>({ kind: 'hero' });

  useEffect(() => {
    if (paused || stage.kind !== 'hero') return;
    const interval = setInterval(() => {
      setActiveIndex((i) => (i + 1) % SUGGESTED_PROMPTS.length);
    }, ROTATION_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [paused, stage.kind]);

  const handleTranscript = useCallback(
    async (text: string) => {
      // No project context → can't run the campaign flow; send to chat.
      if (!projectId) {
        openChat();
        void submit(text);
        setStage({ kind: 'hero' });
        return;
      }
      setStage({ kind: 'parsing', transcript: text });
      try {
        const proposal = await parseVoiceCampaign(projectId, text);
        if (proposal.confidence < LOW_CONFIDENCE_THRESHOLD) {
          // Auto-route low-confidence transcripts to the chat. The founder
          // either gets their question answered or — if they meant a
          // campaign — re-presses the mic and rephrases. No error UI.
          openChat();
          void submit(text);
          setStage({ kind: 'hero' });
          return;
        }
        setStage({ kind: 'confirm', transcript: text, proposal });
      } catch (err) {
        setStage({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Parsing failed.',
          transcript: text,
        });
      }
    },
    [projectId, openChat, submit],
  );

  const rec = useVoiceRecording({
    onTranscript: (text) => void handleTranscript(text),
    onPhaseChange: (phase) => {
      if (phase === 'recording') setStage({ kind: 'hero' });
      if (phase === 'transcribing') setStage({ kind: 'transcribing' });
    },
  });

  const activePrompt = SUGGESTED_PROMPTS[activeIndex];
  const remainingSec = Math.max(0, Math.ceil((60_000 - rec.elapsedMs) / 1000));

  // Hero / recording — single shared card surface
  if (stage.kind === 'hero' || stage.kind === 'transcribing') {
    const showRecording = rec.phase === 'recording';
    const showTranscribing = rec.phase === 'transcribing' || stage.kind === 'transcribing';
    return (
      <Card
        variant="paper"
        className="p-6 md:p-8 lg:p-10 relative overflow-hidden"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <div className="flex flex-col items-center text-center gap-5">
          <Eyebrow tone="rust" prefix="arrow">
            {showRecording
              ? `Listening · ${remainingSec}s left`
              : showTranscribing
                ? 'Transcribing…'
                : 'Try it live'}
          </Eyebrow>
          <h2 className="font-serif font-black text-[36px] md:text-[44px] leading-[1.05] tracking-[-0.02em] text-charcoal">
            {showRecording
              ? 'Keep holding. Release to send.'
              : showTranscribing
                ? 'Got it. One sec…'
                : 'Voice me a campaign.'}
          </h2>
          {!showRecording && !showTranscribing && (
            <p className="text-sm md:text-base text-charcoal-soft max-w-[520px]">
              Press and hold the mic. Tell the AI who to email and what to say. Release to send —
              the AI picks the audience, drafts the steps, and waits for approval.
            </p>
          )}

          {showRecording && rec.interim && (
            <p className="text-sm text-charcoal-soft italic max-w-[640px]">“{rec.interim}”</p>
          )}

          {rec.error && (
            <p className="text-sm text-rust" role="alert">
              {rec.error}
            </p>
          )}

          {/* The mic — press-and-hold. Halo ring is the breathing animation
              in idle, switches to a steady rust glow while recording. */}
          <div className="relative mt-2 mb-1">
            <span
              aria-hidden="true"
              className={`absolute inset-0 rounded-full border-[1.5px] border-rust ${
                showRecording ? 'opacity-100' : paused ? 'opacity-50' : 'animate-mic-halo'
              }`}
            />
            <button
              type="button"
              {...rec.bind}
              aria-label="Press and hold to record a campaign"
              aria-pressed={showRecording}
              className={`relative w-20 h-20 md:w-24 md:h-24 rounded-full border-[1.5px] border-charcoal grid place-items-center select-none touch-none transition-transform ${
                showRecording
                  ? 'bg-rust text-cream scale-105'
                  : 'bg-rust text-cream hover:scale-105 animate-mic-breathe'
              }`}
            >
              <MicIcon className="w-8 h-8 md:w-10 md:h-10" />
            </button>
          </div>

          {!showRecording && !showTranscribing && (
            <button
              type="button"
              onClick={() => {
                if (!projectId) {
                  openChat();
                  void submit(activePrompt);
                } else {
                  // Fallback for keyboard users — clicking a suggestion
                  // pre-fills the chat dock.
                  openChat();
                  void submit(activePrompt);
                }
              }}
              aria-label={`Use prompt: ${activePrompt}`}
              className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-pill border-[1.5px] border-line bg-cream-warm/60 text-sm text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors max-w-[640px]"
            >
              <span aria-hidden="true" className="text-[10px] opacity-60">
                ▸
              </span>
              <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
                Try
              </span>
              <span className="font-serif italic text-charcoal">“{activePrompt}”</span>
            </button>
          )}
        </div>
      </Card>
    );
  }

  // Parsing — quick spinner state
  if (stage.kind === 'parsing') {
    return (
      <Card variant="paper" className="p-6 md:p-8 lg:p-10 text-center space-y-4">
        <Eyebrow tone="rust" prefix="arrow">
          Understanding your request…
        </Eyebrow>
        <p className="text-sm text-charcoal italic max-w-[640px] mx-auto">“{stage.transcript}”</p>
        <div className="w-10 h-10 mx-auto rounded-full border-[1.5px] border-charcoal animate-mic-breathe" />
      </Card>
    );
  }

  // Confirm — inline confirmation card
  if (stage.kind === 'confirm' && projectId) {
    return (
      <InlineConfirm
        projectId={projectId}
        transcript={stage.transcript}
        proposal={stage.proposal}
        onSuccess={(result) => setStage({ kind: 'success', result })}
        onRetry={() => setStage({ kind: 'hero' })}
        onCancel={() => setStage({ kind: 'hero' })}
      />
    );
  }

  // Error — rare; only triggered by parser exceptions. Surfaces a one-line
  // alert with a 'Try again' fallback.
  if (stage.kind === 'error') {
    return (
      <Card variant="paper" className="p-6 md:p-8 border-rust/40 bg-rust/[0.04] space-y-3">
        <Eyebrow tone="rust" prefix="arrow">
          Couldn’t reach the assistant
        </Eyebrow>
        <p className="text-sm text-charcoal" role="alert">
          {stage.message}
        </p>
        {stage.transcript && (
          <p className="text-[13px] text-charcoal-soft italic">“{stage.transcript}”</p>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={() => setStage({ kind: 'hero' })}
            className="px-4 py-2 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors"
          >
            Try again
          </button>
        </div>
      </Card>
    );
  }

  // Success — drafts queued
  if (stage.kind === 'success') {
    const { result } = stage;
    return (
      <Card variant="paper" className="p-6 md:p-8 border-teal-deep/40 bg-teal/[0.06] space-y-4">
        <Eyebrow tone="teal" prefix="rule">
          You’re live
        </Eyebrow>
        <h3 className="font-serif font-black text-[26px] tracking-[-0.02em] text-charcoal">
          <span aria-hidden="true" className="text-teal-deep mr-2">
            ✓
          </span>
          {result.status === 'fired' ? `${result.draftsCreated} drafts queued.` : 'Sequence saved.'}
        </h3>
        <p className="text-[13px] text-charcoal-soft">{result.note}</p>
        <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-end pt-3 border-t-[1px] border-line">
          <button
            type="button"
            onClick={() => setStage({ kind: 'hero' })}
            className="px-4 py-2 rounded-pill text-sm font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors"
          >
            Done
          </button>
          <Link
            to="/projects/queue?status=pending"
            onClick={() => setStage({ kind: 'hero' })}
            className="px-5 py-3 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors text-center no-underline"
          >
            View pending drafts →
          </Link>
        </div>
      </Card>
    );
  }

  return null;
}

/**
 * Inline confirmation card — mirrors VoiceCampaignConfirmationCard but
 * embedded directly in the hero (no modal). Kept inline-local rather
 * than importing the modal version to avoid the dialog chrome that
 * forced the focus-ring artefact.
 */
interface InlineConfirmProps {
  projectId: string;
  transcript: string;
  proposal: VoiceCampaignProposal;
  onSuccess: (result: VoiceCampaignFireResult) => void;
  onRetry: () => void;
  onCancel: () => void;
}

function InlineConfirm({
  projectId,
  transcript,
  proposal,
  onSuccess,
  onRetry,
  onCancel,
}: InlineConfirmProps) {
  const [sequenceName, setSequenceName] = useState(proposal.sequence.name);
  const [steps, setSteps] = useState<VoiceCampaignStep[]>(() =>
    proposal.sequence.steps.map((s) => ({ ...s })),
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
      setError('The AI couldn’t match an existing audience. Try again with more detail.');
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
      onSuccess(result);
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

      <section className="border-l-[2px] border-rust pl-4">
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

      <section className="border-[1.5px] border-line rounded-card p-4 bg-cream-warm/30">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mb-2">
          Audience
        </div>
        {matchExisting ? (
          <div>
            <div className="font-medium text-charcoal">{matchExisting.name}</div>
            <div className="text-[12px] text-charcoal-soft">
              ~{audienceSize} users will receive this
            </div>
          </div>
        ) : (
          <p className="text-sm text-rust">
            No existing audience matched. Try again with more detail, or pick one manually.
          </p>
        )}
      </section>

      <section>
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
              >
                <button
                  type="button"
                  onClick={() => setExpandedStep(expanded ? null : step.stepNumber - 1)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-cream-warm/30 hover:bg-cream-warm/60 transition-colors"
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

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={saveAsRecurring}
          onChange={(e) => setSaveAsRecurring(e.target.checked)}
          className="mt-1"
        />
        <span className="text-[13px]">
          <span className="font-medium text-charcoal">Save as recurring sequence</span>
          <span className="block text-charcoal-soft">
            Off (default) fires once and archives. On keeps catching new matching users on the
            hourly cron tick.
          </span>
        </span>
      </label>

      <div>
        <button
          type="button"
          onClick={() => setShowReasoning((v) => !v)}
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

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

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
