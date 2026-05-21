/**
 * GlobalChatDock — desktop-only fixed-bottom chat entry surface,
 * mounted globally by DashboardLayout so the founder always has the
 * assistant within reach regardless of which route they're on.
 *
 * UX feedback 2026-05-21: the mid-page InlineChatCallout on the
 * Home dashboard alone was insufficient. The chat-first commitment
 * means the dock has to be present on EVERY route, not buried in
 * one section.
 *
 * Surface:
 *   - Small animated mic glyph (mic-breathe) — same animation as the
 *     hero card so the brand feels consistent
 *   - Text input with placeholder "Ask anything about your project…"
 *   - Send button (paper-plane-ish glyph; disabled until non-empty)
 *   - Suggestion chips above the input (collapsible — hidden by
 *     default to keep the dock compact; toggle reveals four chips)
 *   - "Open full chat →" affordance opens the slide-over for history
 *
 * Mobile (<md) keeps using the existing MobileChatDock — this dock
 * is md:hidden equivalent (md:flex). The two never coexist.
 */

import { useRef, useState } from 'react';
import { useChatLauncher } from '@/lib/chat-launcher';

const SUGGESTION_CHIPS: readonly string[] = [
  'What happened in the last 24 hours?',
  'Show pending drafts',
  'Why didn’t this user get an email?',
  'Summarize today’s replies',
];

export function GlobalChatDock() {
  const { submit, openChat } = useChatLauncher();
  const [text, setText] = useState('');
  const [chipsOpen, setChipsOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function fire(payload: string): void {
    const trimmed = payload.trim();
    if (!trimmed) return;
    openChat();
    void submit(trimmed);
    setText('');
    setChipsOpen(false);
  }

  function handleSubmit(e: React.FormEvent): void {
    e.preventDefault();
    fire(text);
  }

  return (
    <div
      // Fixed bottom dock — mounted globally in DashboardLayout. The
      // left offset matches the icon rail's 48px so the dock visually
      // belongs to the main column. z-30 keeps it above page content
      // but under dialogs/modals (which run at z-50).
      className="hidden md:block fixed bottom-0 left-12 right-0 z-30 border-t-[1.5px] border-charcoal bg-cream/95 backdrop-blur supports-[backdrop-filter]:bg-cream/85"
      data-testid="global-chat-dock"
    >
      <div className="max-w-[1280px] mx-auto px-4 lg:px-6 py-3">
        {/* Collapsible suggestion chips. Hidden by default to keep the
            dock compact; toggle opens them above the input. */}
        {chipsOpen && (
          <div
            className="mb-2 flex flex-wrap gap-2 animate-in fade-in"
            aria-label="Suggested prompts"
          >
            {SUGGESTION_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => fire(chip)}
                className="px-3 py-1.5 rounded-pill border border-line bg-cream-warm/60 text-[12px] text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
              >
                {chip}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-center gap-3">
          {/* Mic — same breathing animation as the hero. Opens the
              chat slide-over (voice capture itself lives in the
              voice-campaign modal launched from the hero). */}
          <button
            type="button"
            onClick={() => openChat()}
            aria-label="Open assistant"
            className="w-9 h-9 flex-none rounded-full border-[1.5px] border-charcoal bg-rust text-cream grid place-items-center transition-transform hover:scale-105 animate-mic-breathe"
          >
            <span aria-hidden="true" className="text-base">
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
            className="flex-1 px-4 py-2.5 bg-cream-warm/60 border-[1.5px] border-line rounded-pill text-sm placeholder:text-charcoal-soft focus:outline-none focus:border-charcoal transition-colors"
          />

          {/* Toggle suggestion chips */}
          <button
            type="button"
            onClick={() => setChipsOpen((v) => !v)}
            aria-label={chipsOpen ? 'Hide suggestions' : 'Show suggestions'}
            aria-expanded={chipsOpen}
            className="hidden lg:flex w-9 h-9 flex-none rounded-pill border-[1.5px] border-line items-center justify-center text-charcoal-soft hover:bg-cream-warm hover:text-charcoal transition-colors"
          >
            <span aria-hidden="true">{chipsOpen ? '▾' : '✦'}</span>
          </button>

          <button
            type="submit"
            disabled={!text.trim()}
            aria-label="Send to assistant"
            className="px-4 py-2.5 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-[12px] font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Ask
          </button>

          <button
            type="button"
            onClick={() => openChat()}
            className="hidden lg:block text-[10px] font-mono uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal transition-colors"
          >
            Open full chat →
          </button>
        </form>
      </div>
    </div>
  );
}
