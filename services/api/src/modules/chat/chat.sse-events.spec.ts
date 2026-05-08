/**
 * Unit tests for chat.sse-events.ts
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { assertNever, toMessageEvent, type ChatSseEvent } from './chat.sse-events.js';

describe('ChatSseEvent union', () => {
  it('covers exactly 11 event types', () => {
    // Compile-time enforcement — if a new variant is added, the exhaustive
    // switch below will fail to compile until a case is added.
    // At runtime this test validates the 11 known literal strings are reachable.
    const knownTypes: ChatSseEvent['type'][] = [
      'text_delta',
      'tool_use_start',
      'tool_use_input_delta',
      'tool_use_executing',
      'tool_use_result',
      'model_switched',
      'usage',
      'confirmation_required',
      'error',
      'done',
      'heartbeat',
    ];

    expect(knownTypes).toHaveLength(11);

    // Verify all types are distinct
    const unique = new Set(knownTypes);
    expect(unique.size).toBe(11);
  });

  describe('assertNever exhaustiveness check', () => {
    it('throws when called with an unexpected value', () => {
      // assertNever is designed to be unreachable in correct code.
      // Force-cast to bypass TypeScript at runtime:
      expect(() => assertNever('unknown_type' as never)).toThrow(/Unhandled chat event/);
    });

    it('includes the value in the error message', () => {
      expect(() => assertNever({ type: 'bogus' } as never)).toThrow(/bogus/);
    });
  });

  describe('toMessageEvent', () => {
    it('wraps text_delta in a data string', () => {
      const event: ChatSseEvent = { type: 'text_delta', delta: 'Hello' };
      const msg = toMessageEvent(event);
      expect(typeof msg.data).toBe('string');
      expect(JSON.parse(msg.data)).toEqual({ type: 'text_delta', delta: 'Hello' });
    });

    it('wraps done in a data string', () => {
      const event: ChatSseEvent = { type: 'done' };
      const msg = toMessageEvent(event);
      expect(JSON.parse(msg.data)).toEqual({ type: 'done' });
    });

    it('wraps usage event with all token fields', () => {
      const event: ChatSseEvent = {
        type: 'usage',
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        costMicroUsd: 137,
      };
      const msg = toMessageEvent(event);
      const parsed = JSON.parse(msg.data) as typeof event;
      expect(parsed.type).toBe('usage');
      expect(parsed.costMicroUsd).toBe(137);
    });

    it('wraps tool_use_result with rowCount and ok', () => {
      const event: ChatSseEvent = {
        type: 'tool_use_result',
        toolUseId: 'tu_1',
        toolName: 'af_list_users',
        result: { rows: [] },
        rowCount: 0,
        ok: true,
      };
      const msg = toMessageEvent(event);
      const parsed = JSON.parse(msg.data) as typeof event;
      expect(parsed.type).toBe('tool_use_result');
      expect(parsed.rowCount).toBe(0);
      expect(parsed.ok).toBe(true);
    });

    it('wraps error event', () => {
      const event: ChatSseEvent = { type: 'error', code: 'cap_exceeded', message: 'over cap' };
      const msg = toMessageEvent(event);
      const parsed = JSON.parse(msg.data) as typeof event;
      expect(parsed.code).toBe('cap_exceeded');
    });

    it('wraps heartbeat', () => {
      const event: ChatSseEvent = { type: 'heartbeat' };
      const msg = toMessageEvent(event);
      expect(JSON.parse(msg.data)).toEqual({ type: 'heartbeat' });
    });

    it('wraps confirmation_required with args and token', () => {
      const event: ChatSseEvent = {
        type: 'confirmation_required',
        toolUseId: 'tu_2',
        toolName: 'af_list_users',
        args: { limit: 10 },
        token: 'abc.hmac',
      };
      const msg = toMessageEvent(event);
      const parsed = JSON.parse(msg.data) as typeof event;
      expect(parsed.type).toBe('confirmation_required');
      if (parsed.type === 'confirmation_required') {
        expect(parsed.args).toEqual({ limit: 10 });
        expect(parsed.token).toBe('abc.hmac');
      }
    });
  });
});

describe('exhaustive switch over ChatSseEvent', () => {
  it('handles all 11 variants without hitting default', () => {
    const events: ChatSseEvent[] = [
      { type: 'text_delta', delta: 'hi' },
      { type: 'tool_use_start', toolUseId: 'tu_1', name: 'af_list_users' },
      { type: 'tool_use_input_delta', toolUseId: 'tu_1', delta: '{}' },
      { type: 'tool_use_executing', toolUseId: 'tu_1' },
      {
        type: 'tool_use_result',
        toolUseId: 'tu_1',
        toolName: 'af_list_users',
        result: {},
        ok: true,
      },
      { type: 'model_switched', from: 'haiku', to: 'sonnet' },
      {
        type: 'usage',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 1,
      },
      {
        type: 'confirmation_required',
        toolUseId: 'tu_2',
        toolName: 'af_list_users',
        args: {},
        token: 'tok.hmac',
      },
      { type: 'error', code: 'err', message: 'msg' },
      { type: 'done' },
      { type: 'heartbeat' },
    ];

    const handled: string[] = [];

    for (const event of events) {
      switch (event.type) {
        case 'text_delta':
          handled.push('text_delta');
          break;
        case 'tool_use_start':
          handled.push('tool_use_start');
          break;
        case 'tool_use_input_delta':
          handled.push('tool_use_input_delta');
          break;
        case 'tool_use_executing':
          handled.push('tool_use_executing');
          break;
        case 'tool_use_result':
          handled.push('tool_use_result');
          break;
        case 'model_switched':
          handled.push('model_switched');
          break;
        case 'usage':
          handled.push('usage');
          break;
        case 'confirmation_required':
          handled.push('confirmation_required');
          break;
        case 'error':
          handled.push('error');
          break;
        case 'done':
          handled.push('done');
          break;
        case 'heartbeat':
          handled.push('heartbeat');
          break;
        default:
          assertNever(event);
      }
    }

    expect(handled).toHaveLength(11);
  });
});
