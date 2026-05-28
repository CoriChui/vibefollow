import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useChatStream } from './useChatStream';
import type { ChatSseEvent } from '@/lib/chat-sse-events';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Encode SSE events into a byte stream */
function encodeEvents(events: ChatSseEvent[]): Uint8Array {
  const encoder = new TextEncoder();
  const frames = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
  return encoder.encode(frames);
}

/** Build a mock fetch that returns a ReadableStream of given SSE frames */
function mockFetchStream(
  events: ChatSseEvent[],
  status = 200,
  headers: Record<string, string> = {},
): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'text/event-stream', ...headers }),
    json: () => Promise.resolve({}),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(encodeEvents(events));
        controller.close();
      },
    }),
  });
}

/** Build a mock fetch for 429 */
function mockFetch429(): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok: false,
    status: 429,
    json: () => Promise.resolve({ errors: [{ code: 'cap_exceeded', message: 'cap exceeded' }] }),
    body: null,
  });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('useChatStream', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds user message immediately and parses text_delta', async () => {
    const events: ChatSseEvent[] = [
      { type: 'text_delta', delta: 'Hello ' },
      { type: 'text_delta', delta: 'world' },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'Hi there', { kind: 'none' });
    });

    const messages = result.current.messages;
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('user');
    expect(messages[0].text).toBe('Hi there');
    expect(messages[1].role).toBe('assistant');
    expect(messages[1].text).toBe('Hello world');
  });

  it('parses chunked SSE frames split mid-frame', async () => {
    // Manually build two chunks that split in the middle of a frame boundary
    const encoder = new TextEncoder();
    const chunk1 = encoder.encode(
      'data: {"type":"text_delta","delta":"foo"}\n\ndata: {"type":"text',
    );
    const chunk2 = encoder.encode('_delta","delta":"bar"}\n\ndata: {"type":"done"}\n\n');

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(chunk1);
          controller.enqueue(chunk2);
          controller.close();
        },
      }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    const assistant = result.current.messages.find((m) => m.role === 'assistant');
    expect(assistant?.text).toBe('foobar');
  });

  it('handles 429 and sets error.code === cap_exceeded', async () => {
    vi.stubGlobal('fetch', mockFetch429());

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'Over limit', { kind: 'none' });
    });

    expect(result.current.error?.code).toBe('cap_exceeded');
  });

  it('dispatches tool_use_start', async () => {
    const events: ChatSseEvent[] = [
      { type: 'tool_use_start', toolUseId: 'tu-1', name: 'query_users' },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    const assistant = result.current.messages.find((m) => m.role === 'assistant');
    expect(assistant?.toolCalls).toHaveLength(1);
    expect(assistant?.toolCalls[0].name).toBe('query_users');
    expect(assistant?.toolCalls[0].status).toBe('pending');
  });

  it('dispatches tool_use_input_delta and tool_use_executing', async () => {
    const events: ChatSseEvent[] = [
      { type: 'tool_use_start', toolUseId: 'tu-1', name: 'query_drafts' },
      { type: 'tool_use_input_delta', toolUseId: 'tu-1', delta: '{"limit":' },
      { type: 'tool_use_input_delta', toolUseId: 'tu-1', delta: '10}' },
      { type: 'tool_use_executing', toolUseId: 'tu-1' },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    const tc = result.current.messages.find((m) => m.role === 'assistant')?.toolCalls[0];
    expect(tc?.inputDelta).toBe('{"limit":10}');
    expect(tc?.status).toBe('executing');
  });

  it('dispatches tool_use_result with ok=true', async () => {
    const events: ChatSseEvent[] = [
      { type: 'tool_use_start', toolUseId: 'tu-1', name: 'list_users' },
      {
        type: 'tool_use_result',
        toolUseId: 'tu-1',
        toolName: 'list_users',
        result: [{ id: 'u1' }],
        rowCount: 1,
        ok: true,
      },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    const tc = result.current.messages.find((m) => m.role === 'assistant')?.toolCalls[0];
    expect(tc?.status).toBe('done');
    expect(tc?.rowCount).toBe(1);
    expect(tc?.ok).toBe(true);
  });

  it('dispatches tool_use_result with ok=false', async () => {
    const events: ChatSseEvent[] = [
      { type: 'tool_use_start', toolUseId: 'tu-1', name: 'list_users' },
      {
        type: 'tool_use_result',
        toolUseId: 'tu-1',
        toolName: 'list_users',
        result: null,
        ok: false,
        error: 'Permission denied',
      },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    const tc = result.current.messages.find((m) => m.role === 'assistant')?.toolCalls[0];
    expect(tc?.status).toBe('error');
    expect(tc?.error).toBe('Permission denied');
  });

  it('dispatches model_switched without throwing', async () => {
    const events: ChatSseEvent[] = [
      { type: 'model_switched', from: 'claude-opus-4', to: 'claude-sonnet-4-6' },
      { type: 'text_delta', delta: 'ok' },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    expect(result.current.error).toBeNull();
    const assistant = result.current.messages.find((m) => m.role === 'assistant');
    expect(assistant?.text).toBe('ok');
  });

  it('dispatches usage and attaches to last assistant message', async () => {
    const events: ChatSseEvent[] = [
      { type: 'text_delta', delta: 'reply' },
      {
        type: 'usage',
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        costMicroUsd: 123,
      },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    const assistant = result.current.messages.find((m) => m.role === 'assistant');
    expect(assistant?.usage?.inputTokens).toBe(100);
    expect(assistant?.usage?.outputTokens).toBe(50);
    expect(assistant?.usage?.costMicroUsd).toBe(123);
  });

  it('dispatches confirmation_required without crashing', async () => {
    const events: ChatSseEvent[] = [
      {
        type: 'confirmation_required',
        toolUseId: 'tu-1',
        toolName: 'send_email',
        args: { to: 'user@example.com' },
        token: 'test-token.test-hmac',
      },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    expect(result.current.error).toBeNull();
  });

  it('dispatches error event and sets error state', async () => {
    const events: ChatSseEvent[] = [
      { type: 'error', code: 'auth_failed', message: 'Not authorized' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    expect(result.current.error?.code).toBe('auth_failed');
    expect(result.current.error?.message).toBe('Not authorized');
  });

  it('dispatches heartbeat without crashing', async () => {
    const events: ChatSseEvent[] = [
      { type: 'heartbeat' },
      { type: 'text_delta', delta: 'alive' },
      { type: 'done' },
    ];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    expect(result.current.error).toBeNull();
  });

  it('clearMessages resets messages to empty', async () => {
    const events: ChatSseEvent[] = [{ type: 'text_delta', delta: 'hi' }, { type: 'done' }];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'hello', { kind: 'none' });
    });

    expect(result.current.messages.length).toBeGreaterThan(0);

    act(() => {
      result.current.clearMessages();
    });

    expect(result.current.messages).toHaveLength(0);
  });

  it('isStreaming is false after completion', async () => {
    const events: ChatSseEvent[] = [{ type: 'done' }];
    vi.stubGlobal('fetch', mockFetchStream(events));

    const { result } = renderHook(() => useChatStream());

    await act(async () => {
      await result.current.send('session-1', 'test', { kind: 'none' });
    });

    expect(result.current.isStreaming).toBe(false);
  });

  // Regression: 2026-05-28 — when the SSE stream emits an `error` frame
  // before any text_delta lands, the empty assistant placeholder used to
  // remain in the list and render as a phantom "..." bubble alongside
  // the error banner. Now the reducer drops the pristine placeholder so
  // only the founder's message + the error banner are visible.
  describe('error handling drops empty assistant placeholder', () => {
    it('drops the placeholder when the SSE stream errors before any text', async () => {
      const events: ChatSseEvent[] = [
        {
          type: 'error',
          code: 'invalid_request_error',
          message: 'text content blocks must be non-empty',
        },
      ];
      vi.stubGlobal('fetch', mockFetchStream(events));

      const { result } = renderHook(() => useChatStream());

      await act(async () => {
        await result.current.send('session-1', 'А где драфт?', { kind: 'none' });
      });

      // Only the user message should remain — no phantom assistant bubble.
      const assistantMsgs = result.current.messages.filter((m) => m.role === 'assistant');
      expect(assistantMsgs).toHaveLength(0);
      expect(result.current.messages).toHaveLength(1);
      expect(result.current.messages[0]).toMatchObject({ role: 'user', text: 'А где драфт?' });
      expect(result.current.error?.code).toBe('invalid_request_error');
    });

    it('KEEPS the placeholder when the stream errors AFTER some text streamed', async () => {
      const events: ChatSseEvent[] = [
        { type: 'text_delta', delta: 'I was about to ' },
        { type: 'error', code: 'server_error', message: 'mid-stream failure' },
      ];
      vi.stubGlobal('fetch', mockFetchStream(events));

      const { result } = renderHook(() => useChatStream());

      await act(async () => {
        await result.current.send('session-1', 'hi', { kind: 'none' });
      });

      // Partial assistant content survives — the founder can still see
      // what was generated before the failure.
      const assistantMsgs = result.current.messages.filter((m) => m.role === 'assistant');
      expect(assistantMsgs).toHaveLength(1);
      expect(assistantMsgs[0].text).toBe('I was about to ');
      expect(result.current.error?.code).toBe('server_error');
    });

    it('drops the placeholder on network failure (catch branch)', async () => {
      // fetch rejects → triggers the try/catch path, which also dispatches
      // ASSISTANT_DROP_IF_EMPTY from the finally block.
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network down')));

      const { result } = renderHook(() => useChatStream());

      await act(async () => {
        await result.current.send('session-1', 'hi', { kind: 'none' });
      });

      const assistantMsgs = result.current.messages.filter((m) => m.role === 'assistant');
      expect(assistantMsgs).toHaveLength(0);
      expect(result.current.error?.code).toBe('network_error');
    });
  });
});
