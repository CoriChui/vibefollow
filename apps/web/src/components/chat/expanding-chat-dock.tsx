/**
 * ExpandingChatDock — single-surface desktop chat. Replaces the
 * right-anchored ChatSlideOver on md+. UX feedback 2026-05-21: the
 * right-side slide-over forced the founder to look at two surfaces
 * (page on the left, chat on the right) for one conversation. The
 * expanding dock keeps everything in one column anchored to the
 * input bar — where the founder's hand already is.
 *
 * Three snap states:
 *   collapsed (~56px) — just the input bar at the bottom of the viewport
 *   expanded  (~60vh) — chat history + input; page still visible above
 *                       with a subtle dim backdrop
 *   full      (~95vh) — focused conversation mode for long threads
 *
 * State transitions:
 *   - Click into the input → expand to 60vh
 *   - Chevron-up icon → grow from 60vh to 95vh, then back
 *   - Esc / click outside / chevron-down → collapse to 56px
 *
 * The dock is driven by `useChatLauncher.open` so the Cmd+K palette
 * Ask-AI escape, the dashboard's quick-suggest chips, and any future
 * trigger continue to work via `openChat()`.
 *
 * Mobile (<md) is unchanged — ChatSlideOver + MobileChatDock keep
 * their existing bottom-sheet behaviour. This dock is desktop-only.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageList } from './MessageList';
import { MessageInput } from './MessageInput';
import { ConfirmationBanner } from './ConfirmationBanner';
import { MicIcon } from '@/components/ui/mic-icon';
import { useVoiceRecording } from '@/hooks/useVoiceRecording';
import { createSession, getActiveSession, getSession, postConfirmation } from '@/lib/chat-client';
import { persistedToChatMessages } from '@/lib/chat-hydrate';
import { useChatLauncher } from '@/lib/chat-launcher';
import { useChatContext } from '@/lib/chat-context';
import { useActiveAssistantName } from '@/lib/hooks/active-assistant-name';
import { useChatStream } from '@/hooks/useChatStream';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

type DockState = 'collapsed' | 'expanded' | 'full';

const STATE_HEIGHTS: Record<DockState, string> = {
  // Collapsed = just the input bar, same shape as in the expanded
  // state. Height accommodates the bar's 56px Textarea + 12+12px
  // dock padding + the 3px rust top accent.
  collapsed: '88px',
  expanded: '60vh',
  full: 'calc(100vh - 24px)',
};

export function ExpandingChatDock() {
  const { open: launcherOpen, setOpen: setLauncherOpen, registerSubmit } = useChatLauncher();
  const [pageContext] = useChatContext();
  const assistantName = useActiveAssistantName();
  const { messages, isStreaming, error, pendingConfirmation, send, hydrate, clearConfirmation } =
    useChatStream();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [state, setState] = useState<DockState>('collapsed');
  const containerRef = useRef<HTMLDivElement>(null);

  const isExpanded = state !== 'collapsed';

  // Keep the dock state in sync with the launcher's open flag. When
  // anything else in the app calls `openChat()` (Cmd+K palette, voice
  // campaign, suggestion chip), the dock expands.
  useEffect(() => {
    if (launcherOpen && state === 'collapsed') {
      setState('expanded');
    } else if (!launcherOpen && state !== 'collapsed') {
      setState('collapsed');
    }
  }, [launcherOpen, state]);

  const ensureSession = useCallback(async (): Promise<string | null> => {
    if (sessionId) return sessionId;
    const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (!projectId) {
      setSessionError('No active project — pick one from the project switcher first.');
      return null;
    }
    setSessionError(null);
    try {
      const existing = await getActiveSession(projectId);
      const session = existing ?? (await createSession(projectId));
      setSessionId(session.id);
      try {
        localStorage.setItem('arm.activeChatSessionId', session.id);
      } catch {
        // localStorage unavailable; degrade gracefully
      }
      return session.id;
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Failed to start chat session.');
      return null;
    }
  }, [sessionId]);

  // On first expand, restore the persisted history into the chat stream.
  //
  // CRITICAL: HYDRATE replaces the entire messages array. If the
  // founder sent a message from the COLLAPSED input, the chain is
  // `send()` → SSE stream starts → `setLauncherOpen(true)` → dock
  // expands → this effect fires → hydration fetches the session
  // (which now contains the persisted user message but not the
  // still-streaming assistant message) → HYDRATE clobbers the
  // in-flight assistant placeholder → subsequent SSE deltas target
  // an id that no longer exists and drop on the floor → the founder
  // sees their own message but no answer.
  //
  // We guard against the race two ways:
  //   1. Skip hydration if there is already local state (we trust
  //      whatever the founder has been seeing this session).
  //   2. Skip hydration while a stream is in flight (defensive — a
  //      `send` started in the same tick will set isStreaming=true).
  // Either condition flips `hydrated` so we don't keep retrying.
  useEffect(() => {
    if (!isExpanded || hydrated) return;
    if (messages.length > 0 || isStreaming) {
      setHydrated(true);
      return;
    }
    let cancelled = false;
    const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (!projectId) return;
    void (async () => {
      try {
        const existing = await getActiveSession(projectId);
        if (!existing || cancelled) return;
        setSessionId(existing.id);
        try {
          localStorage.setItem('arm.activeChatSessionId', existing.id);
        } catch {
          // ignore
        }
        const session = await getSession(existing.id);
        if (cancelled) return;
        // Re-check the guard once we have the fetched session — the
        // stream may have started while we were awaiting the fetch.
        if (messages.length > 0 || isStreaming) {
          setHydrated(true);
          return;
        }
        hydrate(persistedToChatMessages(session.messages));
        setHydrated(true);
      } catch {
        // Non-fatal — first send will lazy-create a session.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isExpanded, hydrated, hydrate, messages.length, isStreaming]);

  const handleSend = useCallback(
    async (text: string): Promise<void> => {
      const id = await ensureSession();
      if (!id) return;
      // Mark hydration done BEFORE expanding so the hydration effect
      // (which fires on isExpanded → true) bails at its top guard
      // and can't race against the in-flight send. Without this the
      // late hydrate() can wipe the user message + assistant
      // placeholder; the dock then shows the "Hearing" pill, the
      // pill clears, and nothing arrives.
      setHydrated(true);
      // Expand the dock when a message is submitted from the collapsed
      // input. The launcher.setOpen drives the useEffect above.
      if (state === 'collapsed') setLauncherOpen(true);
      await send(id, text, pageContext);
    },
    [ensureSession, send, pageContext, state, setLauncherOpen],
  );

  // Register the submit handler so Cmd+K palette + suggestion chips
  // can fire messages into the same session.
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  useEffect(() => {
    async function handler(text: string): Promise<void> {
      await handleSendRef.current(text);
    }
    registerSubmit(handler);
    return () => registerSubmit(null);
  }, [registerSubmit]);

  // Hold-to-talk on the dock mic: press-and-hold records, release sends
  // the transcript as a chat message via the same path as typing + Enter.
  //
  // Press-time: dock STAYS COLLAPSED. The mic animates, the halo
  //   pulses, that's enough feedback.
  // Release (phase → 'transcribing'): the "Hearing" pill needs more
  //   room than the 88px collapsed chrome allows, AND the user is
  //   about to see their message + AI response. So we eagerly:
  //     1. set `hydrated=true` so the hydration effect bails when
  //        isExpanded flips true (avoiding the race that wipes the
  //        in-flight user message + assistant placeholder), and
  //     2. expand the dock so the pill + the impending bubble fit.
  const dockRec = useVoiceRecording({
    onTranscript: (text) => {
      void handleSendRef.current(text);
    },
    onPhaseChange: (phase) => {
      if (phase === 'transcribing') {
        setHydrated(true);
        if (state === 'collapsed') setLauncherOpen(true);
      }
    },
  });

  async function handleConfirm(): Promise<void> {
    if (!pendingConfirmation) return;
    const id = await ensureSession();
    if (!id) return;
    await postConfirmation(id, pendingConfirmation.token);
    clearConfirmation();
    await send(id, 'Yes, please proceed with the action.', pageContext);
  }

  function handleDismiss(): void {
    clearConfirmation();
    void (async () => {
      const id = await ensureSession();
      if (!id) return;
      await send(id, 'Cancel that action.', pageContext);
    })();
  }

  const collapse = useCallback(() => {
    setLauncherOpen(false);
  }, [setLauncherOpen]);

  const cycleUp = useCallback(() => {
    if (state === 'collapsed') {
      setLauncherOpen(true);
    } else if (state === 'expanded') {
      setState('full');
    }
  }, [state, setLauncherOpen]);

  const cycleDown = useCallback(() => {
    if (state === 'full') {
      setState('expanded');
    } else if (state === 'expanded') {
      collapse();
    }
  }, [state, collapse]);

  // Esc to collapse from any expanded state.
  useEffect(() => {
    if (!isExpanded) return;
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault();
        collapse();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isExpanded, collapse]);

  const isCapExceeded = error?.code === 'cap_exceeded';

  return (
    <>
      {/* Dim backdrop in expanded states only. Click to collapse — but
          stopPropagation on the dock itself so clicking inside doesn't
          trigger this. */}
      {isExpanded && (
        <div
          aria-hidden="true"
          onClick={collapse}
          className="hidden md:block fixed inset-0 z-20 bg-charcoal/15 transition-opacity"
        />
      )}

      <div
        ref={containerRef}
        data-testid="expanding-chat-dock"
        data-state={state}
        // Anchored to the bottom of the viewport (bottom-2 = 8px). The
        // rust top-stripe is the prominent chat-affordance signature —
        // it's the only place we use rust at this scale, so the
        // Position: the dock now anchors to the right edge of the icon
        // rail (the `--sidebar-w` CSS variable set by IconRail) with a
        // constant 1rem gap, and stops 1rem before the viewport's
        // right edge. When the rail expands from 3.5rem → 14rem the
        // dock shrinks WITH the rail because both `left` and the
        // implicit width follow the variable. The transition matches
        // the rail's own 150ms duration so the two surfaces move as
        // one (founder UX 2026-05-25).
        className="hidden md:flex fixed bottom-2 z-30 flex-col border-[1.5px] border-charcoal border-t-[3px] border-t-rust bg-cream rounded-card shadow-[0_8px_24px_-12px_rgba(20,20,20,0.18)] transition-[height,left] duration-150 ease-out overflow-hidden"
        style={{
          height: STATE_HEIGHTS[state],
          left: 'calc(var(--sidebar-w, 3.5rem) + 1rem)',
          right: '1rem',
        }}
      >
        {/* Header (only visible when expanded) */}
        {isExpanded && (
          <div className="flex-none flex items-center justify-between px-4 lg:px-6 py-2 border-b-[1.5px] border-charcoal/40">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={collapse}
                aria-label="Collapse chat"
                className="text-charcoal-soft hover:text-charcoal text-[12px] font-mono uppercase tracking-[0.12em]"
              >
                ⌄ Collapse
              </button>
              {state === 'expanded' && (
                <button
                  type="button"
                  onClick={cycleUp}
                  aria-label="Expand to full screen"
                  className="text-charcoal-soft hover:text-charcoal text-[12px] font-mono uppercase tracking-[0.12em]"
                >
                  ⌃ Full
                </button>
              )}
              {state === 'full' && (
                <button
                  type="button"
                  onClick={cycleDown}
                  aria-label="Exit full screen"
                  className="text-charcoal-soft hover:text-charcoal text-[12px] font-mono uppercase tracking-[0.12em]"
                >
                  ⌄ Exit full
                </button>
              )}
            </div>
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
              Assistant · esc to close
            </div>
          </div>
        )}

        {/* Banner states */}
        {isExpanded && isCapExceeded && (
          <div
            className="px-5 py-2.5 bg-mustard/20 border-b border-mustard/40 text-[12px] text-mustard font-mono"
            role="alert"
          >
            Monthly chat budget reached — comes back next month.
          </div>
        )}
        {isExpanded && error && !isCapExceeded && (
          <div
            className="px-5 py-2.5 bg-rust/10 border-b border-rust/30 text-[12px] text-rust font-mono"
            role="alert"
          >
            {error.message}
          </div>
        )}
        {isExpanded && sessionError && (
          <div
            className="px-5 py-2.5 bg-rust/10 border-b border-rust/30 text-[12px] text-rust font-mono"
            role="alert"
          >
            {sessionError}
          </div>
        )}
        {isExpanded && pageContext.kind !== 'none' && (
          <div className="px-5 py-1.5 bg-cream-warm border-b border-line">
            <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-charcoal-soft">
              Context: {pageContext.kind.replace(/_/g, ' ')}
            </span>
          </div>
        )}

        {/* History pane (expanded states only) */}
        {isExpanded && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <MessageList messages={messages} />
          </div>
        )}

        {/* Confirmation banner sits above the input bar when present */}
        {isExpanded && pendingConfirmation && (
          <ConfirmationBanner
            toolUseId={pendingConfirmation.toolUseId}
            toolName={pendingConfirmation.toolName}
            args={pendingConfirmation.args}
            token={pendingConfirmation.token}
            onConfirm={handleConfirm}
            onDismiss={handleDismiss}
          />
        )}

        {/* Input bar — unified layout for BOTH collapsed and expanded
            states (UX feedback 2026-05-21). Same row of mic +
            Textarea + Send is always rendered; the only thing that
            differs between states is the dock's overall height (the
            chat history appears above this bar when expanded).
            Unifying the layout fixes the "input section jumps to top
            then collapses" bug that the prior conditional swap
            produced — there is no longer a swap, only a height
            transition.
            Focusing the Textarea expands the dock if it was
            collapsed; the focus-capture on the wrapper picks up
            keyboard focus from the Textarea without firing for the
            dock mic button on its left. */}
        {/* Transcribing preview — bridges the gap between mic release
            and the user message appearing in the chat. While the SSE
            transcript is in flight, the live interim text streams
            into this pill so the founder sees their words being
            heard rather than dead silence (UX feedback 2026-05-21). */}
        {dockRec.phase === 'transcribing' && (
          <div className="flex-none px-4 lg:px-6 pb-1" role="status" aria-live="polite">
            <div className="inline-flex items-center gap-2 max-w-full px-3 py-1.5 rounded-pill border-[1.5px] border-rust/40 bg-cream-warm/60">
              <span
                aria-hidden="true"
                className="flex-none w-3 h-3 rounded-full border-[1.5px] border-rust/30 border-t-rust animate-spin"
              />
              <span className="flex-none font-mono text-[10px] uppercase tracking-[0.18em] text-rust">
                Hearing
              </span>
              <span className="font-serif italic text-[13px] text-charcoal truncate min-w-0">
                {dockRec.interim || '…'}
              </span>
            </div>
          </div>
        )}

        <div className="flex-none mt-auto px-4 lg:px-6 py-3 flex items-center gap-3">
          <div
            className="flex-1 min-w-0"
            onFocusCapture={() => {
              if (state === 'collapsed') setLauncherOpen(true);
            }}
          >
            <MessageInput
              onSubmit={(text) => {
                void handleSend(text);
              }}
              disabled={isStreaming || isCapExceeded}
              disabledPlaceholder={
                isCapExceeded ? 'Monthly chat budget reached' : 'Waiting for response…'
              }
              placeholder={`Tell ${assistantName} what to do…`}
              // Dock owns its own larger hold-to-talk mic to the right
              // of the input — suppress MessageInput's internal
              // dictation button.
              hideDictation
              // Drop the footer hint so the composer collapses to a
              // single row.
              hideFooter
              // Drop MessageInput's own border-t + padding + bg AND
              // switch its inner flex to `items-center` so Send
              // aligns with the dock mic on the same vertical centre.
              bare
            />
          </div>
          {/* Dock mic — press-and-hold dictation. Visual feedback
              mirrors the hero card: when recording, a rust halo ring
              expands + fades around the button (`animate-mic-halo`)
              and the button itself breathes (`animate-mic-breathe`).
              During transcribing (mic released, SSE streaming back),
              a cream spinner ring sits over the mic glyph so the
              founder knows work is still in flight.

              Position: right side of the input row (post-2026-05-25
              UX feedback — matches Claude / ChatGPT conventions where
              the affordance to send / dictate sits on the right). */}
          <div className="relative flex-none w-11 h-11">
            <span
              aria-hidden="true"
              className={`absolute inset-0 rounded-full border-[1.5px] border-rust transition-opacity ${
                dockRec.phase === 'recording' ? 'opacity-100 animate-mic-halo' : 'opacity-0'
              }`}
            />
            <button
              type="button"
              onClick={() => dockRec.toggle()}
              aria-label={dockRec.phase === 'recording' ? 'Stop recording' : 'Start recording'}
              aria-pressed={dockRec.phase === 'recording'}
              disabled={dockRec.phase === 'transcribing'}
              // Matches MessageInput's Send button at 44×44 so input +
              // mic share the same vertical centre line.
              className={`relative w-11 h-11 rounded-full grid place-items-center transition-transform select-none touch-none bg-rust text-cream disabled:opacity-90 disabled:cursor-wait ${
                dockRec.phase === 'recording'
                  ? 'scale-105 animate-mic-breathe'
                  : 'hover:scale-105 active:scale-95'
              }`}
            >
              <MicIcon className="w-5 h-5" />
              {dockRec.phase === 'transcribing' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-1 rounded-full border-[2px] border-cream/30 border-t-cream animate-spin"
                />
              )}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
