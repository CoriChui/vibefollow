import { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from '@/components/ui/sheet';
import { useChatContext } from '@/lib/chat-context';
import { useChatStream } from '@/hooks/useChatStream';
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

interface ChatSlideOverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ChatSlideOver({ open, onOpenChange }: ChatSlideOverProps) {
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
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [projectName] = useState<string>('Project');
  const [hydrated, setHydrated] = useState(false);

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

  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
      <SheetContent
        id="chat-slide-over"
        data-open={open ? 'true' : undefined}
        modal={false}
        onInteractOutside={(e) => {
          // Keep the panel open while the founder uses sidebar / nav / page UI.
          e.preventDefault();
        }}
      >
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
              className="rounded-full h-6 w-6 grid place-items-center text-charcoal-soft hover:text-charcoal hover:bg-cream-warm transition-colors"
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

        {/* Messages */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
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

        {/* Input */}
        <MessageInput
          onSubmit={(text) => {
            void handleSend(text);
          }}
          disabled={isStreaming || isCapExceeded}
          disabledPlaceholder={
            isCapExceeded ? 'Monthly chat budget reached' : 'Waiting for response…'
          }
        />
      </SheetContent>
    </Sheet>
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
