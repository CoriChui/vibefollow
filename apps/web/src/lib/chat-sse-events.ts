// Type-only mirror of services/api/src/modules/chat/chat.sse-events.ts
// Both sides MUST agree on the literal `type` strings.

export type ChatSseEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_use_start'; toolUseId: string; name: string }
  | { type: 'tool_use_input_delta'; toolUseId: string; delta: string }
  | { type: 'tool_use_executing'; toolUseId: string }
  | {
      type: 'tool_use_result';
      toolUseId: string;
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
  // Declared here; emitted in feature 05 (confirmation flow)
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
