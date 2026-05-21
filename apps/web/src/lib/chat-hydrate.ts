/**
 * Persisted-message hydration helpers shared by ChatSlideOver (mobile)
 * and ExpandingChatDock (desktop). The two surfaces both restore the
 * last 20 messages from the chat session on first open, so the
 * shape-narrowing of Anthropic-style content lives here once.
 */

import type { ChatMessage, ToolCall } from '@/hooks/useChatStream';
import type { PersistedChatMessage } from './chat-client';

export function persistedToChatMessages(persisted: PersistedChatMessage[]): ChatMessage[] {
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
    const { text, toolCalls } = splitAssistantContent(m.content);
    out.push({ id: m.id, role: 'assistant', text, toolCalls });
  }
  return out;
}

export function flattenBlocksToText(content: unknown): string {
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

export function splitAssistantContent(content: unknown): {
  text: string;
  toolCalls: ToolCall[];
} {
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
