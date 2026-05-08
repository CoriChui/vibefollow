/**
 * ChatSseEvent — discriminated union of all SSE frames emitted by the chat stream.
 *
 * This file is the backend authority. The frontend mirror lives at:
 *   apps/web/src/lib/chat-sse-events.ts
 *
 * Both files MUST agree on the literal `type` strings AND payload field names.
 * The frontend file is authoritative for shape — update both together.
 *
 * Event types (11 total):
 *   text_delta | tool_use_start | tool_use_input_delta | tool_use_executing |
 *   tool_use_result | model_switched | usage | confirmation_required | error |
 *   done | heartbeat
 */

export type ChatSseEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_use_start'; toolUseId: string; name: string }
  | { type: 'tool_use_input_delta'; toolUseId: string; delta: string }
  | { type: 'tool_use_executing'; toolUseId: string }
  | {
      type: 'tool_use_result';
      toolUseId: string;
      /** Echoed back so consumers can react to specific tools (e.g. dispatching
       *  arm:tool-applied for cache invalidation) without keeping a
       *  toolUseId → name map of their own. */
      toolName: string;
      result: unknown;
      rowCount?: number;
      ok: boolean;
      error?: string;
    }
  | { type: 'model_switched'; from: string; to: string }
  | {
      type: 'usage';
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      costMicroUsd: number;
    }
  // Emitted in feature 05 (confirmation flow)
  | {
      type: 'confirmation_required';
      toolUseId: string;
      toolName: string;
      args: Record<string, unknown>;
      token: string;
    }
  | { type: 'error'; code: string; message: string }
  | { type: 'done' }
  | { type: 'heartbeat' };

/**
 * Exhaustiveness-check helper. Use in default branches of switch statements
 * over ChatSseEvent['type'] to ensure all variants are handled at compile time.
 *
 * @example
 *   switch (event.type) {
 *     case 'text_delta': ...; break;
 *     // ... all cases ...
 *     default: assertNever(event);
 *   }
 */
export function assertNever(x: never): never {
  throw new Error(`Unhandled chat event: ${JSON.stringify(x)}`);
}

/**
 * Wrap a ChatSseEvent as a NestJS MessageEvent-compatible object.
 * The `data` field is JSON-serialized for the SSE wire format.
 */
export function toMessageEvent(event: ChatSseEvent): { data: string } {
  return { data: JSON.stringify(event) };
}
