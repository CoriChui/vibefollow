/**
 * InlineChatCallout — chat input surface that lives inline on the
 * chat-first dashboard, between the hero card and the operational
 * sections. It's not the full chat panel (the slide-over still owns
 * conversation history for M1) — it's the entry point that mirrors
 * the chat input bar, so the founder can type or speak a question
 * without first clicking a launcher button.
 *
 * Empty-state pattern: a tall card with a smaller animated mic on the
 * left of a chat-input field, suggestion chips below. Typing into the
 * field and pressing Enter forwards to chat orchestrator and opens
 * the slide-over (full conversation lives there). The full inline
 * chat surface (replacing the slide-over entirely in chat-first mode)
 * lands in M2 when the concierge work refactors ChatSlideOver.
 */

import { useRef, useState } from 'react';
import { useChatLauncher } from '@/lib/chat-launcher';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';

const SUGGESTION_CHIPS: readonly string[] = [
  'What happened in the last 24 hours?',
  'Show pending drafts',
  'Why didn’t this user get an email?',
  'Summarize today’s replies',
];

export function InlineChatCallout() {
  const { submit, openChat } = useChatLauncher();
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  function fire(payload: string): void {
    const trimmed = payload.trim();
    if (!trimmed) return;
    openChat();
    void submit(trimmed);
    setText('');
  }

  function handleSubmit(e: React.FormEvent): void {
    e.preventDefault();
    fire(text);
  }

  function handleChipClick(chip: string): void {
    fire(chip);
    inputRef.current?.focus();
  }

  function handleMicClick(): void {
    // Same affordance as the hero mic: opens the assistant. Real voice
    // capture lands in M3.
    openChat();
  }

  return (
    <Card variant="paper" className="p-5 md:p-6 lg:p-7">
      <header className="flex items-center justify-between gap-4 mb-4">
        <Eyebrow tone="teal" prefix="rule">
          Your assistant
        </Eyebrow>
        <button
          type="button"
          onClick={openChat}
          className="text-[10px] font-mono uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal transition-colors"
        >
          Open full chat →
        </button>
      </header>

      <form onSubmit={handleSubmit} className="flex items-center gap-3">
        {/* Mic — smaller than the hero mic; still breathes when idle. */}
        <button
          type="button"
          onClick={handleMicClick}
          aria-label="Open the assistant (voice capture comes in M3)"
          className="w-11 h-11 flex-none rounded-full border-[1.5px] border-charcoal bg-rust text-cream grid place-items-center transition-transform hover:scale-105 animate-mic-breathe"
        >
          <span aria-hidden="true" className="text-lg">
            🎙
          </span>
        </button>
        <input
          ref={inputRef}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask anything about your project…"
          aria-label="Chat input"
          className="flex-1 px-4 py-3 bg-cream-warm/60 border-[1.5px] border-line rounded-pill text-sm placeholder:text-charcoal-soft focus:outline-none focus:border-charcoal transition-colors"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="px-4 py-3 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Ask
        </button>
      </form>

      <div className="mt-3 flex flex-wrap gap-2">
        {SUGGESTION_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => handleChipClick(chip)}
            className="px-3 py-1.5 rounded-pill border border-line text-[12px] text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
          >
            {chip}
          </button>
        ))}
      </div>
    </Card>
  );
}
