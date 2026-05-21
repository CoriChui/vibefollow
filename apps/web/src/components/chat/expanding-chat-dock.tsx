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
import { useChatStream } from '@/hooks/useChatStream';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

type DockState = 'collapsed' | 'expanded' | 'full';

const STATE_HEIGHTS: Record<DockState, string> = {
  collapsed: '56px',
  expanded: '60vh',
  full: '95vh',
};

export function ExpandingChatDock() {
  const { open: launcherOpen, setOpen: setLauncherOpen, registerSubmit } = useChatLauncher();
  const [pageContext] = useChatContext();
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
  useEffect(() => {
    if (!isExpanded || hydrated) return;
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
        hydrate(persistedToChatMessages(session.messages));
        setHydrated(true);
      } catch {
        // Non-fatal — first send will lazy-create a session.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isExpanded, hydrated, hydrate]);

  const handleSend = useCallback(
    async (text: string): Promise<void> => {
      const id = await ensureSession();
      if (!id) return;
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
  // Expand the dock on press so the founder sees the message + response
  // stream as soon as they release.
  const dockRec = useVoiceRecording({
    onTranscript: (text) => {
      void handleSendRef.current(text);
    },
    onPhaseChange: (phase) => {
      if (phase === 'recording' && state === 'collapsed') setLauncherOpen(true);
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
        className={
          state === 'collapsed'
            ? // Collapsed: floats above the bottom edge so the macOS / Windows
              //   dock doesn't occlude the input bar. Lateral margins +
              //   rounded-card + shadow make it visually distinct from the
              //   page edge.
              'hidden md:flex fixed bottom-3 left-14 right-3 z-30 flex-col border-[1.5px] border-charcoal bg-cream rounded-card shadow-[0_8px_24px_-12px_rgba(20,20,20,0.18)] transition-[height,bottom,left,right] duration-200 ease-out overflow-hidden'
            : // Expanded / full: docks flush so the height math is predictable.
              'hidden md:flex fixed bottom-0 left-12 right-0 z-30 flex-col border-t-[1.5px] border-charcoal bg-cream/95 backdrop-blur supports-[backdrop-filter]:bg-cream/85 transition-[height,bottom,left,right] duration-200 ease-out overflow-hidden'
        }
        style={{ height: STATE_HEIGHTS[state] }}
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

        {/* Input bar — always visible. Click to expand from collapsed. */}
        <div className="flex-none border-t-[1.5px] border-charcoal/40 px-4 lg:px-6 py-3 flex items-center gap-3">
          <button
            type="button"
            {...dockRec.bind}
            aria-label="Press and hold to dictate a message"
            aria-pressed={dockRec.phase === 'recording'}
            className={`w-9 h-9 flex-none rounded-full grid place-items-center transition-transform select-none touch-none ${
              dockRec.phase === 'recording'
                ? 'bg-rust text-cream scale-105'
                : 'bg-charcoal text-cream hover:scale-105'
            }`}
          >
            <MicIcon className="w-4 h-4" />
          </button>
          <div
            className="flex-1 min-w-0"
            onFocus={() => {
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
            />
          </div>
        </div>
      </div>
    </>
  );
}
