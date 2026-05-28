import { useCallback, useReducer, useRef } from 'react';
import type { ChatSseEvent } from '@/lib/chat-sse-events';
import type { ChatPageContext } from '@/lib/chat-context';
import { getApiUrl } from '@/lib/chat-client';

// ─── Message shape ────────────────────────────────────────────────────────────

export type ToolCallStatus = 'pending' | 'executing' | 'done' | 'error';

export interface ToolCall {
  toolUseId: string;
  name: string;
  inputDelta: string; // accumulated raw JSON delta
  status: ToolCallStatus;
  result?: unknown;
  rowCount?: number;
  ok?: boolean;
  error?: string;
}

export type MessageRole = 'user' | 'assistant' | 'model_switched';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string; // accumulated text content
  toolCalls: ToolCall[];
  /** Set on assistant messages when the assistant finishes */
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    costMicroUsd: number;
  };
  /** Set on model_switched messages */
  modelSwitchedTo?: string;
}

export interface PendingConfirmation {
  toolUseId: string;
  toolName: string;
  args: Record<string, unknown>;
  token: string;
}

// ─── Reducer ──────────────────────────────────────────────────────────────────

type StreamAction =
  | { type: 'USER_MESSAGE'; id: string; text: string }
  | { type: 'ASSISTANT_START'; id: string }
  | { type: 'TEXT_DELTA'; id: string; delta: string }
  | { type: 'TOOL_USE_START'; id: string; toolUseId: string; name: string }
  | { type: 'TOOL_USE_INPUT_DELTA'; id: string; toolUseId: string; delta: string }
  | { type: 'TOOL_USE_EXECUTING'; id: string; toolUseId: string }
  | {
      type: 'TOOL_USE_RESULT';
      id: string;
      toolUseId: string;
      result: unknown;
      rowCount?: number;
      ok: boolean;
      error?: string;
    }
  | {
      type: 'USAGE';
      id: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      costMicroUsd: number;
    }
  | { type: 'MODEL_SWITCHED'; id: string; from: string; to: string }
  | { type: 'CONFIRMATION_REQUIRED'; confirmation: PendingConfirmation }
  | { type: 'CONFIRMATION_CLEAR' }
  | { type: 'CLEAR' }
  /**
   * Drop an in-progress assistant message that produced no usable content.
   * Fires from the SSE error path so a 400 / 5xx / network failure mid-stream
   * doesn't leave a phantom "..." bubble in the dock. The condition guards
   * against deleting a partially-streamed assistant turn that already has
   * text or completed tool calls — those stay visible alongside the error
   * banner so the founder can see what was generated before the failure.
   */
  | { type: 'ASSISTANT_DROP_IF_EMPTY'; id: string }
  /** Replace state with persisted messages on session reload. */
  | { type: 'HYDRATE'; messages: ChatMessage[] };

interface StreamState {
  messages: ChatMessage[];
  pendingConfirmation: PendingConfirmation | null;
}

function reducer(state: StreamState, action: StreamAction): StreamState {
  switch (action.type) {
    case 'USER_MESSAGE':
      return {
        ...state,
        messages: [
          ...state.messages,
          { id: action.id, role: 'user', text: action.text, toolCalls: [] },
        ],
      };

    case 'ASSISTANT_START':
      return {
        ...state,
        messages: [
          ...state.messages,
          { id: action.id, role: 'assistant', text: '', toolCalls: [] },
        ],
      };

    case 'ASSISTANT_DROP_IF_EMPTY':
      return {
        ...state,
        messages: state.messages.filter((m) => {
          if (m.id !== action.id) return true;
          // Keep the message if anything substantive landed on it before the
          // failure — even one streamed character or one tool call is worth
          // showing the founder. Drop only the pristine placeholder.
          const hasText = typeof m.text === 'string' && m.text.length > 0;
          const hasTools = (m.toolCalls?.length ?? 0) > 0;
          return hasText || hasTools;
        }),
      };

    case 'TEXT_DELTA':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id ? { ...m, text: m.text + action.delta } : m,
        ),
      };

    case 'TOOL_USE_START':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id
            ? {
                ...m,
                toolCalls: [
                  ...m.toolCalls,
                  {
                    toolUseId: action.toolUseId,
                    name: action.name,
                    inputDelta: '',
                    status: 'pending' as ToolCallStatus,
                  },
                ],
              }
            : m,
        ),
      };

    case 'TOOL_USE_INPUT_DELTA':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id
            ? {
                ...m,
                toolCalls: m.toolCalls.map((tc) =>
                  tc.toolUseId === action.toolUseId
                    ? { ...tc, inputDelta: tc.inputDelta + action.delta }
                    : tc,
                ),
              }
            : m,
        ),
      };

    case 'TOOL_USE_EXECUTING':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id
            ? {
                ...m,
                toolCalls: m.toolCalls.map((tc) =>
                  tc.toolUseId === action.toolUseId ? { ...tc, status: 'executing' } : tc,
                ),
              }
            : m,
        ),
      };

    case 'TOOL_USE_RESULT':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id
            ? {
                ...m,
                toolCalls: m.toolCalls.map((tc) =>
                  tc.toolUseId === action.toolUseId
                    ? {
                        ...tc,
                        status: action.ok ? 'done' : 'error',
                        result: action.result,
                        rowCount: action.rowCount,
                        ok: action.ok,
                        error: action.error,
                      }
                    : tc,
                ),
              }
            : m,
        ),
      };

    case 'USAGE':
      return {
        ...state,
        messages: state.messages.map((m, i) =>
          // attach usage to the last assistant message
          i === state.messages.length - 1 && m.role === 'assistant'
            ? {
                ...m,
                usage: {
                  inputTokens: action.inputTokens,
                  outputTokens: action.outputTokens,
                  cacheReadTokens: action.cacheReadTokens,
                  cacheWriteTokens: action.cacheWriteTokens,
                  costMicroUsd: action.costMicroUsd,
                },
              }
            : m,
        ),
      };

    case 'MODEL_SWITCHED': {
      // The orchestrator promotes Haiku → Sonnet on every turn that uses a
      // write tool, so this event fires every turn even when the effective
      // model is unchanged from the last turn. Suppress the banner if the
      // most recent model_switched in this session was to the same target —
      // the founder doesn't need to see the same notice repeated.
      let prevSwitchedTo: string | undefined;
      for (let i = state.messages.length - 1; i >= 0; i--) {
        const m = state.messages[i];
        if (m.role === 'model_switched') {
          prevSwitchedTo = m.modelSwitchedTo;
          break;
        }
      }
      if (prevSwitchedTo === action.to) return state;
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: action.id,
            role: 'model_switched',
            text: action.to,
            toolCalls: [],
            modelSwitchedTo: action.to,
          },
        ],
      };
    }

    case 'CONFIRMATION_REQUIRED':
      return {
        ...state,
        pendingConfirmation: action.confirmation,
      };

    case 'CONFIRMATION_CLEAR':
      return {
        ...state,
        pendingConfirmation: null,
      };

    case 'CLEAR':
      return { messages: [], pendingConfirmation: null };

    case 'HYDRATE':
      // Replaces in-memory state on session reload. The pending
      // confirmation is intentionally cleared — its token may have
      // expired during the page reload, and the SSE event that emitted
      // it isn't replayed by the persisted-message stream.
      return { messages: action.messages, pendingConfirmation: null };

    default:
      return state;
  }
}

// ─── SSE frame parser ─────────────────────────────────────────────────────────

/**
 * Parse a complete SSE frame string (multiple lines) into the data payload.
 * Handles: "data: {...}\n" lines within a frame block.
 * Returns null for heartbeat/comment lines with no parseable data.
 */
function parseFrame(frame: string): ChatSseEvent | null {
  const lines = frame.split('\n');
  let data = '';
  for (const line of lines) {
    if (line.startsWith('data: ')) {
      data = line.slice(6).trim();
    }
  }
  if (!data) return null;
  try {
    return JSON.parse(data) as ChatSseEvent;
  } catch {
    return null;
  }
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export interface ChatStreamError {
  code: string;
  message: string;
}

export interface UseChatStreamResult {
  messages: ChatMessage[];
  isStreaming: boolean;
  error: ChatStreamError | null;
  pendingConfirmation: PendingConfirmation | null;
  send: (sessionId: string, text: string, pageContext: ChatPageContext) => Promise<void>;
  clearMessages: () => void;
  clearConfirmation: () => void;
  /**
   * Replace in-memory state with persisted messages — used by ChatSlideOver
   * to restore prior conversation history after a page reload.
   */
  hydrate: (messages: ChatMessage[]) => void;
}

let msgCounter = 0;
function nextId(): string {
  return `msg-${++msgCounter}`;
}

export function useChatStream(): UseChatStreamResult {
  const [state, dispatch] = useReducer(reducer, { messages: [], pendingConfirmation: null });
  const isStreamingRef = useRef(false);
  const [isStreaming, setIsStreaming] = useStateRef(false);
  const [error, setError] = useStateRef<ChatStreamError | null>(null);

  const send = useCallback(
    async (sessionId: string, text: string, pageContext: ChatPageContext) => {
      if (isStreamingRef.current) return;

      isStreamingRef.current = true;
      setIsStreaming(true);
      setError(null);

      // Add user message immediately
      const userMsgId = nextId();
      dispatch({ type: 'USER_MESSAGE', id: userMsgId, text });

      // Start assistant message slot
      const assistantMsgId = nextId();
      dispatch({ type: 'ASSISTANT_START', id: assistantMsgId });

      try {
        const apiUrl = getApiUrl();
        const res = await fetch(`${apiUrl}/chat/sessions/${sessionId}/messages`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, pageContext }),
        });

        if (!res.ok) {
          if (res.status === 429) {
            setError({ code: 'cap_exceeded', message: 'Monthly chat budget reached.' });
            return;
          }
          let code = `http_${res.status}`;
          let message = `HTTP ${res.status}`;
          try {
            const body = (await res.json()) as {
              errors?: Array<{ code: string; message: string }>;
            };
            if (body.errors?.length) {
              code = body.errors[0].code;
              message = body.errors[0].message;
            }
          } catch {
            // ignore parse failure
          }
          setError({ code, message });
          return;
        }

        if (!res.body) {
          setError({ code: 'no_body', message: 'No response body from server.' });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });

          // Split on double newline (SSE frame boundary)
          const frames = buffer.split('\n\n');
          // Last element may be incomplete — keep it in buffer
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            if (!frame.trim()) continue;
            const event = parseFrame(frame);
            if (!event) continue;

            switch (event.type) {
              case 'text_delta':
                dispatch({ type: 'TEXT_DELTA', id: assistantMsgId, delta: event.delta });
                break;
              case 'tool_use_start':
                dispatch({
                  type: 'TOOL_USE_START',
                  id: assistantMsgId,
                  toolUseId: event.toolUseId,
                  name: event.name,
                });
                break;
              case 'tool_use_input_delta':
                dispatch({
                  type: 'TOOL_USE_INPUT_DELTA',
                  id: assistantMsgId,
                  toolUseId: event.toolUseId,
                  delta: event.delta,
                });
                break;
              case 'tool_use_executing':
                dispatch({
                  type: 'TOOL_USE_EXECUTING',
                  id: assistantMsgId,
                  toolUseId: event.toolUseId,
                });
                break;
              case 'tool_use_result':
                dispatch({
                  type: 'TOOL_USE_RESULT',
                  id: assistantMsgId,
                  toolUseId: event.toolUseId,
                  result: event.result,
                  rowCount: event.rowCount,
                  ok: event.ok,
                  error: event.error,
                });
                // Mirror the `arm:tool-applied` event the Apply button
                // dispatches via confirmAndExecute. When the agent applies via
                // verbal confirmation ("yes") the chat-stream is the only
                // signal that downstream listeners (TemplatesGrid refetch,
                // audience cache invalidation, etc.) get — without this, the
                // founder has to manually refresh the page to see updates.
                if (event.ok && typeof window !== 'undefined' && event.toolName) {
                  window.dispatchEvent(
                    new CustomEvent('arm:tool-applied', {
                      detail: { toolName: event.toolName, result: event.result },
                    }),
                  );
                }
                break;
              case 'usage':
                dispatch({
                  type: 'USAGE',
                  id: assistantMsgId,
                  inputTokens: event.inputTokens,
                  outputTokens: event.outputTokens,
                  cacheReadTokens: event.cacheReadTokens,
                  cacheWriteTokens: event.cacheWriteTokens,
                  costMicroUsd: event.costMicroUsd,
                });
                break;
              case 'error':
                setError({ code: event.code, message: event.message });
                // Drop the empty assistant placeholder so the dock doesn't
                // show a phantom "..." bubble alongside the error banner.
                // Partial assistant messages with real text/tool output
                // stay visible — see ASSISTANT_DROP_IF_EMPTY for the
                // exact preservation rule.
                dispatch({ type: 'ASSISTANT_DROP_IF_EMPTY', id: assistantMsgId });
                break;
              case 'model_switched':
                dispatch({
                  type: 'MODEL_SWITCHED',
                  id: nextId(),
                  from: event.from,
                  to: event.to,
                });
                break;
              case 'confirmation_required':
                dispatch({
                  type: 'CONFIRMATION_REQUIRED',
                  confirmation: {
                    toolUseId: event.toolUseId,
                    toolName: event.toolName,
                    args: event.args,
                    token: event.token,
                  },
                });
                break;
              case 'heartbeat':
              case 'done':
                // no-op
                break;
            }
          }
        }
      } catch (err) {
        setError({
          code: 'network_error',
          message: err instanceof Error ? err.message : 'Network error',
        });
      } finally {
        isStreamingRef.current = false;
        setIsStreaming(false);
        // Mirrors the case 'error' branch — drop a still-pristine
        // assistant placeholder so a network failure or non-2xx
        // doesn't leave a phantom "..." bubble in the dock. No-op
        // if the assistant message already accumulated content.
        dispatch({ type: 'ASSISTANT_DROP_IF_EMPTY', id: assistantMsgId });
      }
    },
    [],
  );

  const clearMessages = useCallback(() => {
    dispatch({ type: 'CLEAR' });
  }, []);

  const clearConfirmation = useCallback(() => {
    dispatch({ type: 'CONFIRMATION_CLEAR' });
  }, []);

  const hydrate = useCallback((messages: ChatMessage[]) => {
    dispatch({ type: 'HYDRATE', messages });
  }, []);

  return {
    messages: state.messages,
    isStreaming,
    error,
    pendingConfirmation: state.pendingConfirmation,
    send,
    hydrate,
    clearMessages,
    clearConfirmation,
  };
}

// ─── Small helper: useState that also updates a ref ───────────────────────────
// Avoids stale closures in the async send() while still triggering re-renders.

function useStateRef<T>(initial: T): [T, (v: T) => void] {
  const [val, setVal] = useStateInternal(initial);
  const ref = useRef(val);

  const set = useCallback((v: T) => {
    ref.current = v;
    setVal(v);
  }, []);

  return [val, set];
}

// Re-export useState under an alias so the helper above doesn't recurse
import { useState as useStateInternal } from 'react';
