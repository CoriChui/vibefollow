/**
 * HeroVoiceCard — single-card voice campaign flow.
 *
 *   hero          — default state; prompt cycles every 6s
 *   recording     — press-and-hold the mic; live timer + interim transcript
 *   transcribing  — release; SSE returns the final transcript
 *   parsing       — Claude parses the brief
 *   confirm       — confirmation form rendered INSIDE the same card
 *   success       — confirmation morphs to "X drafts queued"
 *
 * Critical constraint (UX feedback 2026-05-21): every stage renders
 * *inside* the same `<Card>` frame — no swapping to a separate
 * confirmation card or parsing card. The founder presses and holds
 * the mic; everything that follows stays on this surface so the flow
 * feels like one continuous interaction.
 *
 * Low-confidence (< 0.4) transcripts auto-route to the chat dock with
 * the transcript pre-submitted. The founder either gets a campaign
 * confirmation (correctly recognised) or sees the AI answer their
 * question in the chat (it was a question, not a brief).
 *
 * No modal. No focus-ring battle. Press, speak, release.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useChatLauncher } from '@/lib/chat-launcher';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { MicIcon } from '@/components/ui/mic-icon';
import { useStreamingText } from '@/hooks/useStreamingText';
import { useVoiceRecording } from '@/hooks/useVoiceRecording';
import { VoiceCandles } from './voice-candles';
import {
  fireVoiceCampaign,
  parseVoiceCampaign,
  type VoiceCampaignFireResult,
  type VoiceCampaignProposal,
  type VoiceCampaignStep,
} from '@/lib/voice-campaign-client';

const DEFAULT_PROMPTS: readonly string[] = [
  'Send a re-engagement to dormant trial users',
  'Notify users who haven’t activated in 7 days',
  'Re-onboard users who churned this week',
  'Voice me a one-off campaign in under a minute',
];

const ROTATION_INTERVAL_MS = 6000;
const NARRATION_DURATION_MS = 5000;
const LOW_CONFIDENCE_THRESHOLD = 0.4;

interface Props {
  /** When set, the press-and-hold mic drives the voice-campaign flow.
   *  Without it (e.g. on a non-project route) the mic falls back to
   *  opening the chat dock. */
  projectId?: string;
  /** Override the rotating TRY-pill prompts with data-aware ones the
   *  parent has derived (e.g. "I see 47 dormant trial users — voice a
   *  re-engagement?"). Falls back to DEFAULT_PROMPTS when empty/omitted. */
  prompts?: readonly string[];
  /** Optional narration event. When set, the headline animates to
   *  `message` for ~5s before fading back to "Voice me a campaign."
   *  Each new `key` re-triggers the narration (so identical messages
   *  can repeat). */
  narration?: { message: string; key: string | number } | null;
  /** Optional content rendered as a thin bottom-edge ribbon inside the
   *  hero card. Used by the dashboard to attach the 7-day sparkline
   *  strip to the bottom of the hero (mission-control band — UX
   *  proposal B, 2026-05-21). The ribbon sits below the main content
   *  area with a top border separator and reduced padding. */
  ribbon?: React.ReactNode;
}

type Stage =
  | { kind: 'hero' }
  | { kind: 'parsing'; transcript: string }
  | { kind: 'confirm'; transcript: string; proposal: VoiceCampaignProposal }
  | { kind: 'success'; result: VoiceCampaignFireResult }
  | { kind: 'error'; message: string; transcript?: string };

export function HeroVoiceCard({ projectId, prompts, narration, ribbon }: Props = {}) {
  const { openChat, submit } = useChatLauncher();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [stage, setStage] = useState<Stage>({ kind: 'hero' });
  const [activeNarration, setActiveNarration] = useState<string | null>(null);

  const promptList = prompts && prompts.length > 0 ? prompts : DEFAULT_PROMPTS;

  useEffect(() => {
    if (paused || stage.kind !== 'hero') return;
    const interval = setInterval(() => {
      setActiveIndex((i) => (i + 1) % promptList.length);
    }, ROTATION_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [paused, stage.kind, promptList.length]);

  // Reset the rotation pointer when the prompt list changes (e.g.
  // data-aware prompts arrived after the dashboard's audience fetch
  // resolved) so we don't read off the end of a shorter list.
  useEffect(() => {
    setActiveIndex(0);
  }, [promptList]);

  // Narration controller — when the parent pushes a new event, show
  // it in the headline for NARRATION_DURATION_MS before fading back
  // to the default title. Re-keying the prop forces a fresh display.
  useEffect(() => {
    if (!narration) return;
    setActiveNarration(narration.message);
    const t = setTimeout(() => setActiveNarration(null), NARRATION_DURATION_MS);
    return () => clearTimeout(t);
  }, [narration?.key, narration?.message]);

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
          // Auto-route low-confidence transcripts to the chat. No error UI.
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
  });

  const activePrompt = promptList[activeIndex % promptList.length] ?? DEFAULT_PROMPTS[0];
  const showRecording = rec.phase === 'recording';
  const showTranscribing = rec.phase === 'transcribing';

  // Single card surface. Eyebrow + title change per stage; the body
  // beneath them swaps content without ever swapping the card. Within
  // the hero stage, the title stays put even during recording — the
  // mic's own pulse is the recording indicator.
  const { eyebrow, title } = stageHeader(stage);

  return (
    <Card
      variant="paper"
      className={cn(
        'relative overflow-hidden flex flex-col',
        // De-emphasised post-2026-05-25: Home now leads with stats +
        // queue glance per founder request ("слишком много интерфейса
        // занимает"). The hero stays prominent enough to invite voice
        // input but no longer dominates the viewport — content-sized
        // with a modest minimum so the mic + pill don't crowd each
        // other on small viewports.
        'min-h-[40vh] md:min-h-[36vh] lg:min-h-[36vh]',
      )}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* Main content area — vertically centered inside the tall card.
          Outer gap-8 lays out the three discrete groups (header cluster,
          mic, prompt). The header cluster (eyebrow + headline + copy)
          uses a tighter inner gap so it reads as one unit. */}
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-8 px-6 py-8 md:px-8 md:py-10 lg:px-10">
        <div className="flex flex-col items-center gap-3">
          <Eyebrow tone={stage.kind === 'success' ? 'teal' : 'rust'} prefix="arrow">
            {eyebrow}
          </Eyebrow>
          {/* Headline. While `activeNarration` is set (parent pushed a
              "the AI just did X" event), it replaces the default title
              and fades back after NARRATION_DURATION_MS. Keyed swap
              triggers a fresh fade-in via tailwindcss-animate. */}
          <h2
            key={activeNarration ?? title}
            className="font-serif font-black text-[28px] md:text-[34px] leading-[1.05] tracking-[-0.02em] text-charcoal animate-in fade-in-0 duration-300"
          >
            {activeNarration ?? title}
          </h2>

          {/* Hero copy — visible whenever the hero shell is on screen.
              That includes recording, transcribing, AND parsing — the
              screen must not shape-shift between idle and any of those
              sub-states (UX feedback 2026-05-21). */}
          {(stage.kind === 'hero' || stage.kind === 'parsing') && (
            <p className="text-sm md:text-base text-charcoal-soft max-w-[520px]">
              Press and hold the mic. Tell the AI who to email and what to say. Release to send —
              the AI picks the audience, drafts the steps, and waits for approval.
            </p>
          )}

          {/* Hook-level errors (mic permission, transcription failure). */}
          {rec.error && stage.kind === 'hero' && (
            <p className="text-sm text-rust" role="alert">
              {rec.error}
            </p>
          )}

          {/* Focal hairline — sits just below the description and acts
              as a visual anchor between the header cluster and the mic.
              Hidden during confirm/success/error stages where the mic
              isn't on screen. */}
          {(stage.kind === 'hero' || stage.kind === 'parsing') && (
            <span aria-hidden="true" className="mt-1 block w-12 h-[1.5px] bg-rust/40" />
          )}
        </div>

        {stage.kind === 'confirm' && projectId && (
          <ConfirmBody
            projectId={projectId}
            transcript={stage.transcript}
            proposal={stage.proposal}
            onSuccess={(result) => setStage({ kind: 'success', result })}
            onRetry={() => setStage({ kind: 'hero' })}
            onCancel={() => setStage({ kind: 'hero' })}
          />
        )}

        {stage.kind === 'success' && (
          <SuccessBody result={stage.result} onDone={() => setStage({ kind: 'hero' })} />
        )}

        {stage.kind === 'error' && (
          <ErrorBody
            message={stage.message}
            transcript={stage.transcript}
            onRetry={() => {
              rec.resetError();
              setStage({ kind: 'hero' });
            }}
          />
        )}

        {/* The mic is visible during hero AND parsing — parsing reuses
            the same button surface with a spinner ring on top of the
            mic glyph (UX feedback 2026-05-21: no separate "Picking the
            audience…" screen). The button is non-interactive while
            transcribing/parsing. */}
        {(stage.kind === 'hero' || stage.kind === 'parsing') && (
          <div className="relative">
            {/* Halo ring expands + fades during recording. Hidden when
                idle so the surface is calm until the founder presses. */}
            <span
              aria-hidden="true"
              className={`absolute inset-0 rounded-full border-[1.5px] border-rust transition-opacity ${
                showRecording ? 'opacity-100 animate-mic-halo' : 'opacity-0'
              }`}
            />
            <button
              type="button"
              {...rec.bind}
              disabled={showTranscribing || stage.kind === 'parsing'}
              aria-label="Press and hold to record a campaign"
              aria-pressed={showRecording}
              // Tactility — gradient surface (lighter top → deeper
              // bottom) gives the disc a sense of mass, the inset
              // highlight pseudo via `before:` overlay reads as a soft
              // gloss. Hover lifts the button via shadow + scale.
              className={cn(
                'relative w-24 h-24 md:w-28 md:h-28 lg:w-32 lg:h-32 rounded-full grid place-items-center select-none touch-none transition-all',
                'border-[1.5px] border-charcoal/80',
                'bg-gradient-to-b from-[#d2735a] to-[#a85133] text-cream',
                'shadow-[0_10px_22px_-8px_rgba(168,81,51,0.55),inset_0_1px_0_rgba(255,255,255,0.18)]',
                'before:absolute before:inset-x-4 before:top-2 before:h-1/3 before:rounded-full before:bg-cream/15 before:blur-md before:pointer-events-none',
                showRecording
                  ? 'scale-105 animate-mic-breathe'
                  : 'hover:scale-105 hover:shadow-[0_14px_28px_-10px_rgba(168,81,51,0.55),inset_0_1px_0_rgba(255,255,255,0.22)]',
                'disabled:opacity-90 disabled:cursor-wait',
              )}
            >
              <MicIcon className="relative w-10 h-10 md:w-12 md:h-12 lg:w-14 lg:h-14 drop-shadow-[0_1px_0_rgba(0,0,0,0.15)]" />
              {/* Parsing spinner — a thin ring spinning around the mic
                  glyph. Sits on top of the button surface so the
                  identity of "this is the mic" stays anchored. */}
              {stage.kind === 'parsing' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-1 rounded-full border-[2px] border-cream/30 border-t-cream animate-spin"
                />
              )}
            </button>
          </div>
        )}

        {/* Bottom slot — single position that swaps content based on
            sub-state. Default: rotating "TRY …" prompt suggestion.
            During recording / transcribing / parsing: the transcript
            in the SAME pill, typed in via useStreamingText so the
            text reveals progressively even when the underlying value
            arrives in one shot (e.g. parsing stage, where the full
            transcript is known up front). */}
        {(stage.kind === 'hero' || stage.kind === 'parsing') && (
          <BottomSlot
            stage={stage}
            interim={rec.interim}
            stream={rec.stream}
            showRecording={showRecording}
            showTranscribing={showTranscribing}
            activePrompt={activePrompt}
            onUsePrompt={() => {
              openChat();
              void submit(activePrompt);
            }}
          />
        )}
      </div>

      {/* Bottom ribbon — slim strip pinned to the card's lower edge.
          Renders only when the parent supplies content (e.g. the
          7-day sparkline strip). Visually a continuation of the card,
          separated by a hairline top border + the cream-warm tint so
          it reads as a "dashboard band" inside the hero. */}
      {ribbon && (
        <div className="flex-none border-t-[1.5px] border-line bg-cream-warm/40 px-6 py-3 md:px-8 lg:px-10">
          {ribbon}
        </div>
      )}
    </Card>
  );
}

interface BottomSlotProps {
  stage: Stage;
  interim: string;
  stream: MediaStream | null;
  showRecording: boolean;
  showTranscribing: boolean;
  activePrompt: string;
  onUsePrompt: () => void;
}

/**
 * Bottom slot of the hero card. Three states share the same pill
 * footprint so the layout never shifts:
 *
 *   idle         → rotating "TRY …" suggestion button
 *   recording    → ChatGPT-style audio-reactive candle bars (the
 *                  microphone amplitude live-feed)
 *   transcribing → typed-out transcript (SSE delta-driven)
 *   parsing      → typed-out transcript (full text known up front)
 *
 * The streaming text hook is mounted only in the text states so the
 * timer doesn't fight the audio waveform's RAF loop.
 */
function BottomSlot({
  stage,
  interim,
  stream,
  showRecording,
  showTranscribing,
  activePrompt,
  onUsePrompt,
}: BottomSlotProps) {
  // Recording → live waveform pill (no text yet).
  if (showRecording) {
    return (
      <div
        className="mt-2 inline-flex items-center gap-3 px-5 py-3 rounded-pill border-[1.5px] border-rust/40 bg-cream-warm/60 max-w-[720px]"
        role="status"
        aria-live="off"
      >
        <span className="font-mono text-[12px] uppercase tracking-[0.18em] text-rust">Live</span>
        <VoiceCandles stream={stream} className="text-rust" />
      </div>
    );
  }
  // Transcribing or parsing → typed-out transcript pill.
  if (showTranscribing || stage.kind === 'parsing') {
    return (
      <StreamedTranscriptPill
        target={stage.kind === 'parsing' ? stage.transcript : interim}
        label={stage.kind === 'parsing' ? 'Heard' : 'Hearing'}
      />
    );
  }
  // Idle hero → rotating TRY suggestion.
  return (
    <button
      type="button"
      onClick={onUsePrompt}
      aria-label={`Use prompt: ${activePrompt}`}
      className="mt-2 inline-flex items-center gap-2 px-5 py-3 rounded-pill border-[1.5px] border-line bg-cream-warm/60 text-[15px] text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors max-w-[720px]"
    >
      <span aria-hidden="true" className="text-[10px] opacity-60">
        ▸
      </span>
      <span className="font-mono text-[12px] uppercase tracking-[0.18em] text-charcoal-soft">
        Try
      </span>
      <span className="font-serif italic text-[15px] text-charcoal">“{activePrompt}”</span>
    </button>
  );
}

function StreamedTranscriptPill({ target, label }: { target: string; label: string }) {
  const streamed = useStreamingText(target);
  return (
    <div
      className="mt-2 inline-flex items-center gap-3 px-5 py-3 rounded-pill border-[1.5px] border-rust/40 bg-cream-warm/60 max-w-[720px]"
      role="status"
      aria-live="polite"
    >
      <span className="font-mono text-[12px] uppercase tracking-[0.18em] text-rust">{label}</span>
      <span className="font-serif italic text-[16px] md:text-[17px] text-charcoal leading-snug">
        “{streamed || '…'}
        {streamed.length < target.length && (
          <span
            aria-hidden="true"
            className="ml-[2px] inline-block w-[2px] h-[1em] align-middle bg-rust animate-pulse"
          />
        )}
        ”
      </span>
    </div>
  );
}

function stageHeader(stage: Stage): { eyebrow: string; title: string } {
  // Hero + parsing share the same eyebrow + title (UX feedback
  // 2026-05-21: parsing must NOT swap to a "Picking the audience…"
  // screen — the mic spinner + in-place transcript carry the state).
  if (stage.kind === 'hero' || stage.kind === 'parsing') {
    return { eyebrow: 'Try it live', title: 'Voice me a campaign.' };
  }
  if (stage.kind === 'confirm') {
    return { eyebrow: 'Confirm your campaign', title: 'Here’s what the AI heard.' };
  }
  if (stage.kind === 'success') {
    return {
      eyebrow: 'You’re live',
      title:
        stage.result.status === 'fired'
          ? `${stage.result.draftsCreated} drafts queued.`
          : 'Sequence saved.',
    };
  }
  return { eyebrow: 'Couldn’t reach the assistant', title: 'Try again.' };
}

function SuccessBody({ result, onDone }: { result: VoiceCampaignFireResult; onDone: () => void }) {
  return (
    <div className="w-full max-w-[640px] space-y-4">
      <p className="text-[13px] text-charcoal-soft">{result.note}</p>
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-center pt-3 border-t-[1px] border-line">
        <button
          type="button"
          onClick={onDone}
          className="px-4 py-2 rounded-pill text-sm font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors"
        >
          Done
        </button>
        <Link
          to="/projects/queue?status=pending"
          onClick={onDone}
          className="px-5 py-3 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors text-center no-underline"
        >
          View pending drafts →
        </Link>
      </div>
    </div>
  );
}

function ErrorBody({
  message,
  transcript,
  onRetry,
}: {
  message: string;
  transcript?: string;
  onRetry: () => void;
}) {
  return (
    <div className="w-full max-w-[520px] space-y-3">
      <p className="text-sm text-charcoal" role="alert">
        {message}
      </p>
      {transcript && <p className="text-[13px] text-charcoal-soft italic">“{transcript}”</p>}
      <div className="flex justify-center pt-2">
        <button
          type="button"
          onClick={onRetry}
          className="px-4 py-2 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors"
        >
          Try again
        </button>
      </div>
    </div>
  );
}

interface ConfirmBodyProps {
  projectId: string;
  transcript: string;
  proposal: VoiceCampaignProposal;
  onSuccess: (result: VoiceCampaignFireResult) => void;
  onRetry: () => void;
  onCancel: () => void;
}

/**
 * In-card confirmation body. Mirrors what the old InlineConfirm card
 * showed but without its own `<Card>` wrapper — the parent already
 * owns the card frame.
 */
function ConfirmBody({
  projectId,
  transcript,
  proposal,
  onSuccess,
  onRetry,
  onCancel,
}: ConfirmBodyProps) {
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
    <div className="w-full max-w-[720px] text-left space-y-5">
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
    </div>
  );
}
