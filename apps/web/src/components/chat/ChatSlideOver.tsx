import { useEffect, useRef, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from '@/components/ui/sheet';
import { useChatContext } from '@/lib/chat-context';
import { useChatStream } from '@/hooks/useChatStream';
import { useIsBelow } from '@/lib/viewport';
import { useChatLauncher } from '@/lib/chat-launcher';
import { MOBILE_CHAT_DOCK_HEIGHT } from './mobile-chat-dock';
import {
  createSession,
  getActiveSession,
  getSession,
  postConfirmation,
  type PersistedChatMessage,
} from '@/lib/chat-client';
import type { ChatMessage, ToolCall } from '@/hooks/useChatStream';
import { MessageList } from './MessageList';
import { MessageInput } from './MessageInput';
import { UsageMeter } from './UsageMeter';
import { ConfirmationBanner } from './ConfirmationBanner';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

/**
 * Controls how the chat composer is rendered at <md:
 * - `'inside'`  — composer lives inside the bottom sheet (M4 default).
 * - `'dock-anchored'` — composer lives in the persistent `<MobileChatDock>`
 *   outside the sheet; the sheet renders message history only and leaves
 *   56px of bottom padding for the dock peek. Default for the new mobile
 *   chat-dock pattern.
 *
 * At md+ both modes behave identically: the desktop right-anchored slide-
 * over always renders its own internal composer.
 */
export type MobileChatInputMode = 'inside' | 'dock-anchored';

interface ChatSlideOverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Mobile composer placement. Default `'dock-anchored'` — the active
   * input lives in `<MobileChatDock>` and the sheet shows conversation
   * history only. Pass `'inside'` to preserve the M4 in-sheet composer
   * (used by tests / fallback at desktop).
   */
  mobileInputMode?: MobileChatInputMode;
}

// Snap point fractions used by the <md bottom-sheet variant.
//
// `inside` mode preserves the M4 contract (half / full); `dock-anchored`
// mode caps the max at 95% of the viewport so the dock peek (56px +
// safe-area) is always visible underneath the sheet, mirroring the
// Slack/Discord pattern where the dock is the active input surface.
const SNAP_INSIDE_HALF = 0.5;
const SNAP_INSIDE_FULL = 1;
const SNAP_DOCK_HALF = 0.6;
const SNAP_DOCK_FULL = 0.95;
const DRAG_THRESHOLD_PX = 60;

export function ChatSlideOver({
  open,
  onOpenChange,
  mobileInputMode = 'dock-anchored',
}: ChatSlideOverProps) {
  const [pageContext] = useChatContext();
  const {
    messages,
    isStreaming,
    error,
    pendingConfirmation,
    send,
    hydrate,
    clearMessages,
    clearConfirmation,
  } = useChatStream();
  const { registerSubmit } = useChatLauncher();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [projectName] = useState<string>('Project');
  const [hydrated, setHydrated] = useState(false);

  // Mobile bottom-sheet snap state. At md+ the sheet renders right-anchored
  // and `expanded` is ignored (the desktop slide-over is always full-height).
  const isMobile = useIsBelow('md');
  const [expanded, setExpanded] = useState<boolean>(false);

  // Dock-anchored mode hides the in-sheet composer at <md and leaves the
  // input job to `<MobileChatDock>`. At md+ this is irrelevant — the
  // right-anchored slide-over always renders its own internal composer.
  const dockAnchored = isMobile && mobileInputMode === 'dock-anchored';

  // Reset the sheet to half-height every time the founder re-opens it on
  // mobile so the surface always presents predictably.
  useEffect(() => {
    if (!open) setExpanded(false);
  }, [open]);

  // On first open, eagerly resolve the active session AND restore its
  // last 20 persisted messages into the chat-stream state. Without this,
  // a page reload showed an empty chat panel even when the api had
  // history for the session — the founder had to re-open or re-ask.
  useEffect(() => {
    if (!open || hydrated) return;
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
          // jsdom-style env without localStorage — degrade gracefully
        }
        const session = await getSession(existing.id);
        if (cancelled) return;
        hydrate(persistedToChatMessages(session.messages));
        setHydrated(true);
      } catch {
        // Non-fatal — ensureSession on first send still creates a session
        // if needed. We just don't show prior history.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, hydrated, hydrate]);

  // Lazy-create the session on first send so the input is usable
  // immediately. Pre-creating on open caused a "Connecting to chat…"
  // dead state when the chat-session endpoint was slow / unauthorized.
  async function ensureSession(): Promise<string | null> {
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
      // Persist so descendant components (e.g. TemplatePatchPreview's
      // Apply button) can hit /confirm-execute without prop-drilling
      // the session id through the message tree.
      try {
        localStorage.setItem('arm.activeChatSessionId', session.id);
      } catch {
        // localStorage unavailable — Apply button degrades gracefully
      }
      return session.id;
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Failed to start chat session.');
      return null;
    }
  }

  async function handleSend(text: string) {
    const id = await ensureSession();
    if (!id) return;
    await send(id, text, pageContext);
  }

  async function handleNewChat() {
    const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (!projectId) return;
    try {
      const created = await createSession(projectId);
      setSessionId(created.id);
      clearMessages();
      // The new session has no persisted messages yet — keep `hydrated`
      // true so the effect doesn't re-fetch and clobber the cleared state.
      setHydrated(true);
    } catch {
      // Silently handled
    }
  }

  async function handleConfirm() {
    if (!pendingConfirmation) return;
    const id = await ensureSession();
    if (!id) return;
    await postConfirmation(id, pendingConfirmation.token);
    clearConfirmation();
    await send(id, 'Yes, please proceed with the action.', pageContext);
  }

  function handleDismiss() {
    clearConfirmation();
    void (async () => {
      const id = await ensureSession();
      if (!id) return;
      await send(id, 'Cancel that action.', pageContext);
    })();
  }

  const isCapExceeded = error?.code === 'cap_exceeded';

  // Register the chat submit handler with the launcher context so the
  // mobile dock (which lives outside this component's tree) can fire
  // messages into the same session. The registration tears itself down
  // on unmount so the dock doesn't call into a stale closure.
  //
  // `registerSubmit` is `useCallback`-stable for the lifetime of the
  // provider; `handleSend` closes over `send` + `ensureSession` which
  // are themselves stable, so re-registering on every render would only
  // churn the ref without changing behaviour. The handler is captured
  // afresh on each render — fine since `registerSubmit` writes to a ref
  // and the next render simply overwrites that ref.
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  useEffect(() => {
    async function handler(text: string): Promise<void> {
      await handleSendRef.current(text);
    }
    registerSubmit(handler);
    return () => {
      registerSubmit(null);
    };
  }, [registerSubmit]);

  // Mobile-only modal behaviour: the bottom sheet uses the standard modal
  // backdrop (tap-outside closes via Radix Dialog), drag handle expands /
  // collapses snap state, drag-down past threshold dismisses. Desktop
  // (md+) preserves the existing non-modal right-anchored slide-over so
  // the founder can use sidebar + nav while chatting.
  const modal = isMobile;
  const side = isMobile ? 'bottom' : 'right';
  // Dock-anchored mode uses slightly smaller snap points so the dock
  // peek is always visible underneath the sheet (Slack/Discord pattern).
  // `inside` mode keeps the M4 contract (half + full).
  const snapPoints = isMobile
    ? dockAnchored
      ? [expanded ? SNAP_DOCK_FULL : SNAP_DOCK_HALF]
      : [expanded ? SNAP_INSIDE_FULL : SNAP_INSIDE_HALF]
    : undefined;

  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={modal}>
      <SheetContent
        id="chat-slide-over"
        data-open={open ? 'true' : undefined}
        data-snap={isMobile ? (expanded ? 'full' : 'half') : undefined}
        modal={modal}
        side={side}
        snapPoints={snapPoints}
        onInteractOutside={(e) => {
          // At md+ the founder uses sidebar / nav / page UI while the panel
          // is open — preserve it. On mobile the sheet is modal and tap-
          // outside dismissal is the expected behaviour, so let Radix handle
          // it (don't preventDefault).
          if (!isMobile) e.preventDefault();
        }}
      >
        {/* Drag handle (mobile only) — tap to toggle half/full, drag down
            to dismiss. Lives ABOVE the header so the founder can grab it
            without obscuring the title. At md+ this row collapses. */}
        {isMobile && (
          <ChatSheetDragHandle
            expanded={expanded}
            onToggle={() => setExpanded((prev) => !prev)}
            onDismiss={() => onOpenChange(false)}
          />
        )}

        {/* Header */}
        <SheetHeader>
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <SheetTitle className="truncate">{projectName}</SheetTitle>
            <UsageMeter spentMicroUsd={0} monthlyCapMicroUsd={10_000_000} />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void handleNewChat();
              }}
              className="text-[11px] font-mono uppercase tracking-[0.1em] text-teal-deep hover:opacity-70 transition-opacity"
              aria-label="Start new chat"
            >
              New chat
            </button>
            <SheetClose
              className="rounded-full h-11 w-11 md:h-6 md:w-6 grid place-items-center text-charcoal-soft hover:text-charcoal hover:bg-cream-warm transition-colors"
              aria-label="Close chat"
            >
              ✕
            </SheetClose>
          </div>
        </SheetHeader>

        {/* Cap-exceeded banner */}
        {isCapExceeded && (
          <div
            className="px-5 py-2.5 bg-mustard/20 border-b border-mustard/40 text-[12px] text-mustard font-mono"
            role="alert"
          >
            Monthly chat budget reached — comes back next month.
          </div>
        )}

        {/* Other error banner */}
        {error && !isCapExceeded && (
          <div
            className="px-5 py-2.5 bg-rust/10 border-b border-rust/30 text-[12px] text-rust font-mono"
            role="alert"
          >
            {error.message}
          </div>
        )}

        {/* Session-creation error banner */}
        {sessionError && (
          <div
            className="px-5 py-2.5 bg-rust/10 border-b border-rust/30 text-[12px] text-rust font-mono"
            role="alert"
          >
            {sessionError}
          </div>
        )}

        {/* Page context indicator */}
        {pageContext.kind !== 'none' && (
          <div className="px-5 py-1.5 bg-cream-warm border-b border-line shrink-0">
            <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-charcoal-soft">
              Context: {pageContext.kind.replace(/_/g, ' ')}
            </span>
          </div>
        )}

        {/* Messages — dock-anchored mode leaves 56px of bottom padding so
            the last message isn't occluded by the persistent floating
            dock underneath the sheet. */}
        <div
          className="flex-1 flex flex-col min-h-0 overflow-hidden"
          style={dockAnchored ? { paddingBottom: `${MOBILE_CHAT_DOCK_HEIGHT}px` } : undefined}
        >
          <MessageList messages={messages} />
        </div>

        {/* Confirmation banner */}
        {pendingConfirmation && (
          <ConfirmationBanner
            toolUseId={pendingConfirmation.toolUseId}
            toolName={pendingConfirmation.toolName}
            args={pendingConfirmation.args}
            token={pendingConfirmation.token}
            onConfirm={handleConfirm}
            onDismiss={handleDismiss}
          />
        )}

        {/* Input — the composer tracks the iOS Safari visual viewport so
            the OS keyboard never occludes it. Desktop pass-through keeps
            the existing inline-in-footer layout.
            Hidden entirely in dock-anchored mode at <md: the persistent
            `<MobileChatDock>` outside the sheet is the active input. */}
        {!dockAnchored && (
          <MessageInput
            onSubmit={(text) => {
              void handleSend(text);
            }}
            disabled={isStreaming || isCapExceeded}
            disabledPlaceholder={
              isCapExceeded ? 'Monthly chat budget reached' : 'Waiting for response…'
            }
            dodgeKeyboard={isMobile}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

// ── Drag handle for the mobile bottom-sheet variant ─────────────────────────
//
// Visible only at <md. Tapping the bar toggles between the half-height and
// full-height snap points. Dragging down past `DRAG_THRESHOLD_PX` either
// collapses from full → half or dismisses the sheet entirely from half →
// closed; dragging up past the same threshold expands from half → full.
//
// Pointer events on the bar element itself — not the surrounding content —
// so MessageList scrolling and Textarea focus inside the sheet are
// unaffected.

interface ChatSheetDragHandleProps {
  expanded: boolean;
  onToggle: () => void;
  onDismiss: () => void;
}

function ChatSheetDragHandle({ expanded, onToggle, onDismiss }: ChatSheetDragHandleProps) {
  // Refs (not state) so the pointer-up handler reads the same drag delta
  // that was last written by pointer-move. Using `useState` here caused
  // the up-handler to read the stale `0` initial value because state
  // updates are batched and not applied between move + up in the same
  // tick.
  const startYRef = useRef<number | null>(null);
  const deltaYRef = useRef<number>(0);

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    startYRef.current = e.clientY;
    deltaYRef.current = 0;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // JSDOM may not implement pointer capture — best-effort.
    }
  }
  function onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (startYRef.current == null) return;
    deltaYRef.current = e.clientY - startYRef.current;
  }
  function onPointerUp(e: React.PointerEvent<HTMLButtonElement>) {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const dy = deltaYRef.current;
    startYRef.current = null;
    deltaYRef.current = 0;
    // Drag-down significantly: collapse one step (full → half → closed).
    if (dy > DRAG_THRESHOLD_PX) {
      if (expanded) {
        onToggle();
      } else {
        onDismiss();
      }
      return;
    }
    // Drag-up significantly: expand (half → full). No-op if already full.
    if (dy < -DRAG_THRESHOLD_PX) {
      if (!expanded) onToggle();
      return;
    }
    // Below threshold — treat as a tap; toggle.
    onToggle();
  }

  return (
    <button
      type="button"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        startYRef.current = null;
        deltaYRef.current = 0;
      }}
      aria-label={expanded ? 'Collapse chat sheet' : 'Expand chat sheet'}
      aria-expanded={expanded}
      data-testid="chat-sheet-drag-handle"
      className="w-full pt-2 pb-1 shrink-0 grid place-items-center touch-none focus-visible:outline-none"
    >
      <span aria-hidden="true" className="h-1.5 w-12 rounded-full bg-charcoal/30" />
    </button>
  );
}

// ── Persisted message → ChatMessage adapter ──────────────────────────────────
//
// The api stores Anthropic-shaped content (string for plain text or an
// array of blocks for assistant turns with tool_use). The chat-stream's
// in-memory shape is denormalised: each ChatMessage carries a flat
// `text` + a `toolCalls[]` array. The adapter here is best-effort —
// content blocks are concatenated into `text`, tool_use blocks become
// ToolCall entries in `done` status (mid-stream tool-use deltas / inputs
// aren't replayable from persisted form, so we render the final card
// without input-delta animation).

function persistedToChatMessages(persisted: PersistedChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of persisted) {
    if (m.role === 'system' || m.role === 'tool_call' || m.role === 'tool_result') {
      // System prompts + tool plumbing aren't surfaced in the UI; skip.
      continue;
    }
    if (m.role === 'user') {
      out.push({
        id: m.id,
        role: 'user',
        text: typeof m.content === 'string' ? m.content : flattenBlocksToText(m.content),
        toolCalls: [],
      });
      continue;
    }
    // assistant
    const { text, toolCalls } = splitAssistantContent(m.content);
    out.push({ id: m.id, role: 'assistant', text, toolCalls });
  }
  return out;
}

function flattenBlocksToText(content: unknown): string {
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (b && typeof b === 'object' && (b as { type?: string }).type === 'text') {
          return (b as { text?: string }).text ?? '';
        }
        return '';
      })
      .join('');
  }
  return '';
}

function splitAssistantContent(content: unknown): { text: string; toolCalls: ToolCall[] } {
  if (typeof content === 'string') {
    return { text: content, toolCalls: [] };
  }
  if (!Array.isArray(content)) return { text: '', toolCalls: [] };
  let text = '';
  const toolCalls: ToolCall[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const t = (block as { type?: string }).type;
    if (t === 'text') {
      text += (block as { text?: string }).text ?? '';
    } else if (t === 'tool_use') {
      const tu = block as { id?: string; name?: string; input?: unknown };
      toolCalls.push({
        toolUseId: tu.id ?? '',
        name: tu.name ?? '',
        inputDelta: tu.input ? JSON.stringify(tu.input) : '',
        status: 'done',
        ok: true,
      });
    }
  }
  return { text, toolCalls };
}
