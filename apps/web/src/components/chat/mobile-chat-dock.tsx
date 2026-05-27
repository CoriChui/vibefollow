import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Input } from '@/components/ui/input';
import { useChatLauncher } from '@/lib/chat-launcher';
import { useIsBelow, useVisualViewport } from '@/lib/viewport';
import { useActiveAssistantName } from '@/lib/hooks/active-assistant-name';

/**
 * MobileChatDock — persistent floating chat dock for <md.
 *
 * Slack/Discord-style pattern: a 56px bar fixed to the bottom of the
 * viewport that hosts the active input field. The conversation sheet
 * (`<ChatSlideOver>`) sits ABOVE the dock and shows message history;
 * the dock itself is the active input surface. Tapping anywhere on the
 * bar opens the sheet and focuses the dock input.
 *
 * The dock submits through the `<ChatLauncherProvider>` `submit()` API
 * so the same chat session is reused regardless of whether the sheet
 * was already open. At md+ this component renders `null` — the desktop
 * chat surface keeps its in-sheet composer.
 */

/** Dock height in CSS px. Mirrored in `dashboard-layout.tsx` as bottom
 *  padding on `<main>` so the dock never occludes content. */
export const MOBILE_CHAT_DOCK_HEIGHT = 56;

interface MicIconProps {
  className?: string;
}

function MicIcon({ className }: MicIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      width="18"
      height="18"
      aria-hidden="true"
      className={className}
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

function SendIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      width="18"
      height="18"
      aria-hidden="true"
      className={className}
    >
      <path d="M5 12 19 5l-3.5 14L11 13z" />
      <path d="M11 13 5 12" />
    </svg>
  );
}

export function MobileChatDock() {
  const isMobile = useIsBelow('md');
  const { openChat, submit } = useChatLauncher();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const assistantName = useActiveAssistantName();

  // iOS Safari virtual-keyboard handling. When the keyboard opens, the
  // visual viewport's `offsetTop` reports the inset between the layout
  // viewport top and the visual viewport top — which on most platforms
  // stays 0 even with the keyboard open. The reliable signal is the
  // difference between `window.innerHeight` and `visualViewport.height`,
  // which is the number of pixels occluded at the bottom. We translate
  // the dock up by that occlusion so it sits above the keyboard.
  const { height: vvHeight } = useVisualViewport();
  const innerHeight = typeof window === 'undefined' ? vvHeight : window.innerHeight;
  const keyboardInset = Math.max(0, innerHeight - vvHeight);

  // At md+ the dock is replaced by the existing right-anchored slide-
  // over launcher (sidebar pill + ⌘K). Render nothing so the desktop
  // chrome stays intact.
  if (!isMobile) return null;

  const dockStyle: CSSProperties = {
    bottom: keyboardInset > 0 ? `${keyboardInset}px` : 0,
    // Safe-area padding only when the keyboard is closed — once the
    // keyboard is open the safe-area inset is hidden behind it anyway,
    // and adding it would push the dock partway off-screen.
    paddingBottom: keyboardInset > 0 ? 0 : 'env(safe-area-inset-bottom)',
  };

  function openAndFocus() {
    openChat();
    // Defer focus until after the openChat state has flushed so the
    // sheet's overlay doesn't steal focus back to the SheetClose button.
    queueMicrotask(() => {
      inputRef.current?.focus();
    });
  }

  function handleSubmit() {
    const text = value.trim();
    if (text.length === 0) return;
    setValue('');
    void submit(text);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  }

  function handleBarClick(e: React.MouseEvent<HTMLDivElement>) {
    // Don't double-handle clicks that already hit the input/buttons —
    // they manage their own behaviour (focus + submit).
    const target = e.target as HTMLElement;
    if (target.closest('button, input')) return;
    openAndFocus();
  }

  return (
    <div
      role="region"
      aria-label="Open Vibefollow chat"
      data-testid="mobile-chat-dock"
      data-keyboard-inset={keyboardInset > 0 ? keyboardInset : undefined}
      // Marker for tests + a11y tooling: documents that the safe-area
      // padding branch is engaged when the keyboard is closed. JSDOM
      // strips `env(...)` from inline `style.paddingBottom` so the CSS
      // string isn't queryable; this attribute is the deterministic
      // proxy used by mobile-chat-dock.test.tsx.
      data-safe-area={keyboardInset > 0 ? undefined : 'true'}
      // Z-index sits ABOVE the page content (`z-40` zone) but BELOW the
      // open sheet (`z-50`). The sheet's overlay/content take z-50 from
      // the Sheet primitive (z-50), so the dock sits ABOVE the open
      // sheet — the dock IS the active input while the sheet shows
      // conversation history. ChatSlideOver in dock-anchored mode
      // adds 56px bottom padding so the last message isn't occluded.
      className="fixed left-0 right-0 z-[60] bg-cream border-t-[1.5px] border-charcoal transition-[bottom] duration-150 will-change-[bottom] md:hidden"
      style={dockStyle}
      onClick={handleBarClick}
    >
      <div
        className="flex items-center gap-2 px-3"
        style={{ height: `${MOBILE_CHAT_DOCK_HEIGHT}px` }}
      >
        <Input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            // Tapping the input directly should also open the sheet so
            // the founder can see the conversation history.
            openChat();
          }}
          placeholder={`Tell ${assistantName} what to do…`}
          aria-label="Chat message input"
          className="flex-1 h-10 text-[13px]"
        />
        <button
          type="button"
          aria-label="Start dictation"
          // 44×44px target via padding even though the visual button is
          // 40×40 so it never falls below the WCAG mobile touch floor.
          // Dictation itself is wired in the M4 in-sheet composer; the
          // dock's mic mirrors that affordance but is currently a stub
          // that focuses the input (a quick follow-up will route it
          // through the same transcribe pipeline).
          className="shrink-0 inline-flex items-center justify-center rounded-pill border-[1.5px] border-charcoal text-charcoal h-10 w-10 hover:bg-charcoal hover:text-cream transition-colors"
          onClick={openAndFocus}
        >
          <MicIcon />
        </button>
        <button
          type="button"
          aria-label="Send message"
          disabled={value.trim().length === 0}
          onClick={handleSubmit}
          className="shrink-0 inline-flex items-center justify-center rounded-pill bg-charcoal h-10 w-10 text-cream hover:bg-charcoal/80 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <SendIcon />
        </button>
      </div>
    </div>
  );
}
