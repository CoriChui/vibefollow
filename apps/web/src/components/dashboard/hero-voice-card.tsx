/**
 * HeroVoiceCard — the showcase entry point for voice-driven campaigns
 * on the chat-first dashboard. Visible only when the founder's chat
 * has no history yet (and cycled back in periodically on later
 * sessions per the spec).
 *
 * This component ships the *visual shell* in M1: animated mic, serif
 * headline, rotating suggested prompts. The actual voice capture +
 * transcription + parsing pipeline lands in M3. For M1 a click on the
 * mic (or on any suggested prompt) opens the existing chat slide-over
 * via useChatLauncher so the founder lands inside the assistant.
 *
 * Animation system: a gentle 1.5s breathing scale + an expanding halo
 * ring around the mic. See `apps/web/tailwind.config.ts` keyframes
 * `mic-breathe` and `mic-halo`. The same animation system is reused
 * by the empty-state mic inside the chat input bar (M1.5 — coming
 * with the inline chat surface).
 */

import { useEffect, useState } from 'react';
import { useChatLauncher } from '@/lib/chat-launcher';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { VoiceCampaignModal } from '@/components/voice/voice-campaign-modal';
import { MicIcon } from '@/components/ui/mic-icon';

/**
 * Suggested prompts rotate every 6 seconds. Static list — no LLM call
 * because the copy is marketing-facing and unpredictable generation
 * would create UI churn the founder shouldn't have to interpret.
 */
const SUGGESTED_PROMPTS: readonly string[] = [
  'Send a re-engagement to dormant trial users',
  'Notify users who haven’t activated in 7 days',
  'Re-onboard users who churned this week',
  'Voice me a one-off campaign in under a minute',
];

const ROTATION_INTERVAL_MS = 6000;

interface Props {
  /** When set, clicking the mic opens the voice-campaign modal (M3
   *  flow). Without it the mic falls back to opening the chat slide-
   *  over — useful when the hero card renders outside a project context. */
  projectId?: string;
}

export function HeroVoiceCard({ projectId }: Props = {}) {
  const { openChat, submit } = useChatLauncher();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);

  useEffect(() => {
    if (paused) return;
    const interval = setInterval(() => {
      setActiveIndex((i) => (i + 1) % SUGGESTED_PROMPTS.length);
    }, ROTATION_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [paused]);

  function handleMicClick(): void {
    if (projectId) {
      setVoiceOpen(true);
    } else {
      // No project context — fall back to opening the chat slide-over
      // so the founder still has somewhere to land.
      openChat();
    }
  }

  function handlePromptClick(prompt: string): void {
    // Fire the prompt into the chat as if the founder typed it.
    void submit(prompt);
  }

  const activePrompt = SUGGESTED_PROMPTS[activeIndex];

  return (
    <Card
      variant="paper"
      className="p-6 md:p-8 lg:p-10 relative overflow-hidden"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="flex flex-col items-center text-center gap-5">
        <Eyebrow tone="rust" prefix="arrow">
          Try it live
        </Eyebrow>
        <h2 className="font-serif font-black text-[36px] md:text-[44px] leading-[1.05] tracking-[-0.02em] text-charcoal">
          Voice me a campaign.
        </h2>
        <p className="text-sm md:text-base text-charcoal-soft max-w-[520px]">
          Tell the AI who to email and what to say. Under sixty seconds, spoken plainly — it parses
          the audience, drafts the steps, and waits for your approval.
        </p>

        {/* The mic — visual focal point. Two stacked layers:
             - a breathing scale on the button itself (mic-breathe)
             - an outward halo ring drawn underneath (mic-halo)
             Both pause when the user hovers, so the page doesn't fight
             for attention while the founder reads. */}
        <div className="relative mt-2 mb-1">
          <span
            aria-hidden="true"
            className={`absolute inset-0 rounded-full border-[1.5px] border-rust ${
              paused ? '' : 'animate-mic-halo'
            }`}
          />
          <button
            type="button"
            onClick={handleMicClick}
            aria-label="Start a voice campaign (opens assistant)"
            className={`relative w-20 h-20 md:w-24 md:h-24 rounded-full border-[1.5px] border-charcoal bg-rust text-cream grid place-items-center transition-transform hover:scale-105 ${
              paused ? '' : 'animate-mic-breathe'
            }`}
          >
            <MicIcon className="w-8 h-8 md:w-10 md:h-10" />
          </button>
        </div>

        {/* Rotating suggested prompt. Clickable — fires the prompt into
            the chat orchestrator via the launcher's submit handler. */}
        <button
          type="button"
          onClick={() => handlePromptClick(activePrompt)}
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
      </div>
      {projectId && (
        <VoiceCampaignModal projectId={projectId} open={voiceOpen} onOpenChange={setVoiceOpen} />
      )}
    </Card>
  );
}
